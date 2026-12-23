import { placeComponents } from "./components";
import {
  Draft,
  WORLD_FRAMES,
  cross3,
  type Constraint,
  type DimensionKind,
  type Frame,
  type Id,
  type PlaneRef,
  type Sketch,
  type Vec2,
  type Vec3,
} from "@bettercad/sketch";
import { evaluate } from "@bettercad/ui/expr";
import type { CadConstraint, CadDimension, CadEntity, CadNurbs, CadParameter, CadSketch, Decoded, Operand, P3, PlanarCurve, UV } from "./cadir";

/**
 * Turns a decoded Fusion design (#1051) into BetterCad's own pieces: user parameters, and each sketch with its
 * geometry, constraints and sizes, placed where Fusion had it. Pure, so it is tested without the decoder.
 *
 * Release 1 brings the bodies in exactly as Fusion built them (as STEP, from the same decoder), so nothing here is a
 * modelling step: the sketches sit beside the bodies to read, edit and extrude from again.
 */

export type ParamUnit = "mm" | "deg" | "none";

export interface F3dParameter {
  name: string;
  expression: string;
  unit: ParamUnit;
  comment?: string;
}

export interface F3dSketch {
  /** Fusion's name for the sketch ("Sketch1", "Lid outline"). */
  name: string;
  /** The sketch, with a placeholder id: the importer gives it its step's id. */
  sketch: Sketch;
}

/** How a sketch we made ties back to Fusion's, for the steps that use it (release 2). */
export interface SketchLink {
  /** Fusion's sketch id. */
  fusion: string;
  /** Our entity id for each of Fusion's. */
  ids: Map<string, Id>;
  /** 1 when our plane's normal points the way Fusion's did, -1 when it points the other way. */
  sense: 1 | -1;
}

export interface Converted {
  params: F3dParameter[];
  sketches: F3dSketch[];
  /** One per sketch, in the same order. */
  links: SketchLink[];
  /** Turns a Fusion parameter into an expression with the names that came across. */
  expressions: Expressions;
  /** Turned a quarter turn about X, because Fusion had Y up. */
  yUp: boolean;
  /** The timeline as Fusion has it: each step's name and what kind it is, for the summary. */
  steps: { name: string; kind: string }[];
  /** What didn't come across, in plain words: one line per kind of thing, with a count. */
  dropped: string[];
}

const DEG = 180 / Math.PI;

export function convert(raw: Decoded): Converted {
  // Each component's sketches in the design's coordinates, where its bodies are.
  const d = placeComponents(raw).decoded;
  const yUp = d.upAxis === "y";
  const dropped = new Counter();
  const params = d.design.parameters ?? [];
  const byId = new Map(params.map((p) => [p.id, p]));

  // Every sketch size keeps Fusion's name (d1, d2…), so expressions that use them keep working.
  const sizeNames = new Set<string>();
  for (const c of d.design.sketch_constraints ?? []) {
    const v = (c.relation.value as { value?: CadDimension } | undefined)?.value;
    if (v && (v.kind === "parameter" || v.kind === "negated") && typeof v.value === "string") {
      const p = byId.get(v.value);
      if (p) sizeNames.add(p.name);
    }
  }
  const user = params.filter((p) => !p.owner);
  const known = new Set([...user.map((p) => p.name), ...sizeNames]);
  const expr = new Expressions(byId, known);

  const out: F3dParameter[] = user.map((p) => {
    const unit = unitOf(p);
    return { name: p.name, expression: expr.of(p, unit), unit, ...(p.comment ? { comment: p.comment } : {}) };
  });
  if (expr.literal) dropped.add(`${expr.literal === 1 ? "1 expression" : `${expr.literal} expressions`} BetterCad can't read yet came in as numbers`);

  const owners = new Map((d.design.features ?? []).map((f) => [f.id, f]));
  const order = timeline(d);
  const entities = group(d.design.sketch_entities ?? [], (e) => e.sketch);
  const constraints = group(d.design.sketch_constraints ?? [], (c) => c.sketch);
  const sketches: F3dSketch[] = [];
  const links: SketchLink[] = [];
  const rank = (s: CadSketch) => order.get(s.owner ?? "") ?? Infinity;
  for (const s of [...(d.design.sketches ?? [])].sort((a, b) => rank(a) - rank(b))) {
    const f = s.plane.resolved;
    if (!f) {
      dropped.add("a sketch whose plane couldn't be read");
      continue;
    }
    const name = owners.get(s.owner)?.name ?? s.name ?? `Sketch ${sketches.length + 1}`;
    const made = sketchOf(s, name, entities.get(s.id) ?? [], constraints.get(s.id) ?? [], byId, expr, yUp, dropped);
    sketches.push({ name, sketch: made.sketch });
    links.push(made.link);
  }

  const steps = [...(d.design.features ?? [])]
    .sort((a, b) => (order.get(a.id) ?? Infinity) - (order.get(b.id) ?? Infinity))
    .map((f) => ({ name: f.name ?? "", kind: f.definition?.operation?.kind ?? "step" }));
  return { params: out, sketches, links, yUp, steps, dropped: dropped.lines(), expressions: expr };
}

/** Counts what was left out, by kind, for one line each in the summary. */
class Counter {
  private n = new Map<string, number>();
  add(what: string) {
    this.n.set(what, (this.n.get(what) ?? 0) + 1);
  }
  lines(): string[] {
    return [...this.n].map(([what, n]) => (n === 1 ? what : `${what} (${n})`));
  }
}

function group<T>(xs: T[], key: (x: T) => string): Map<string, T[]> {
  const m = new Map<string, T[]>();
  for (const x of xs) m.set(key(x), [...(m.get(key(x)) ?? []), x]);
  return m;
}

function unitOf(p: CadParameter): ParamUnit {
  const k = p.kind?.value;
  if (k?.angle) return "deg";
  if (k?.length) return "mm";
  return "none";
}

/**
 * Fusion's expressions in BetterCad's words. CADIR writes one as text with `$0`, `$1`… for the parameters it uses, and
 * units in brackets ("3[mm]", "mainsCableDiameter + 5[mm]"). BetterCad's parser takes numbers, + − × ÷, brackets,
 * names and the units mm, cm, m, in and deg; anything else (a function, a unit it doesn't know, a name it won't have)
 * falls back to the value Fusion worked out, so the size is right even when the link is lost.
 */
export class Expressions {
  literal = 0;
  constructor(
    private byId: Map<string, CadParameter>,
    private known: Set<string>,
  ) {}

  of(p: CadParameter, unit: ParamUnit): string {
    const text = this.text(p);
    if (text !== null && this.readable(text)) return text;
    this.literal++;
    return valueText(p, unit);
  }

  /** The expression when it uses other parameters BetterCad has (a step's distance set by `height`), else undefined. */
  linked(p: CadParameter): string | undefined {
    const text = this.text(p);
    return text !== null && /\$\d/.test(this.raw(p)) && this.readable(text) ? text : undefined;
  }

  private raw(p: CadParameter): string {
    const v = p.definition.value as { kind?: string; value?: { text?: string } } | undefined;
    return v?.kind === "neutral" ? (v.value?.text ?? "") : "";
  }

  /** The expression with its parameters named, or null when it names one BetterCad won't have. */
  private text(p: CadParameter): string | null {
    const def = p.definition;
    if (def.kind !== "expression") return null;
    const neutral = def.value as { kind: string; value?: { text: string; refs: { target: { kind: string; value?: string } }[] } } | undefined;
    if (neutral?.kind !== "neutral" || !neutral.value) return null;
    const { text, refs } = neutral.value;
    let ok = true;
    const named = text.replace(/\$(\d+)/g, (_, i: string) => {
      const target = refs[Number(i)]?.target;
      const ref = target?.kind === "parameter" && target.value ? this.byId.get(target.value) : undefined;
      if (!ref || !this.known.has(ref.name)) ok = false;
      return ref?.name ?? "?";
    });
    if (!ok) return null;
    return named
      .replace(/\[\s*(mm|cm|m|in|deg)\s*\]/gi, " $1")
      .replace(/\s+/g, " ")
      .trim();
  }

  private readable(text: string): boolean {
    if (/[[\]]/.test(text)) return false;
    const scope = Object.fromEntries([...this.known].map((n) => [n, 1]));
    try {
      evaluate(text, scope);
      return true;
    } catch {
      return false;
    }
  }
}

/** A parameter's value as BetterCad text: mm and degrees, rounded to a micron or a thousandth of a degree. */
function valueText(p: CadParameter, unit: ParamUnit): string {
  const v = p.value?.kind === "number" ? (p.value.value ?? 0) : 0;
  const n = unit === "deg" ? v * DEG : v;
  const r = Math.round(n * 1000) / 1000;
  return unit === "none" ? `${r}` : `${r} ${unit}`;
}

/** A point turned from Fusion's Y up to BetterCad's Z up: a quarter turn about X. */
const up = (p: Vec3, yUp: boolean): Vec3 => (yUp ? [p[0], -p[2], p[1]] : p);
const v3 = (p: P3): Vec3 => [p.x, p.y, p.z];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sub3 = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];

/**
 * Where an imported sketch goes: on an origin plane when it is parallel to one (offset along it), so it reads "On the
 * XY plane" and its grid lines up; otherwise on a plane fixed in place with Fusion's own frame. `to2d` takes Fusion's
 * sketch coordinates into the chosen plane's; `flip` says whether that mirrors them, which turns arcs round.
 */
export function placeSketch(
  resolved: NonNullable<CadSketch["plane"]["resolved"]>,
  yUp: boolean,
): { plane: PlaneRef; to2d: (p: UV) => Vec2; flip: boolean; sense: 1 | -1 } {
  const o = up(v3(resolved.origin), yUp);
  const x = up(v3(resolved.x_axis), yUp);
  const y = up(v3(resolved.y_axis), yUp);
  const n = up(v3(resolved.z_axis), yUp);
  const world = (["XY", "XZ", "YZ"] as const).find((k) => Math.abs(Math.abs(dot(WORLD_FRAMES[k].normal, n)) - 1) < 1e-9);
  let plane: PlaneRef;
  let frame: Frame;
  if (world) {
    const w = WORLD_FRAMES[world];
    const offset = clean(dot(o, w.normal));
    plane = { kind: "world", plane: world, offset };
    frame = { origin: [w.normal[0] * offset, w.normal[1] * offset, w.normal[2] * offset], x: w.x, normal: w.normal };
  } else {
    frame = { origin: o, x, normal: n };
    plane = { kind: "fixed", offset: 0, frame };
  }
  const fy = cross3(frame.normal, frame.x);
  const to2d = (p: UV): Vec2 => {
    const w: Vec3 = [o[0] + x[0] * p.u + y[0] * p.v, o[1] + x[1] * p.u + y[1] * p.v, o[2] + x[2] * p.u + y[2] * p.v];
    const d = sub3(w, frame.origin);
    return [clean(dot(d, frame.x)), clean(dot(d, fy))];
  };
  // Fusion's u and v axes as they land in the plane: a negative turn means the sketch is seen from behind.
  const a = to2d({ u: 1, v: 0 });
  const b = to2d({ u: 0, v: 1 });
  const z = to2d({ u: 0, v: 0 });
  const flip = (a[0] - z[0]) * (b[1] - z[1]) - (a[1] - z[1]) * (b[0] - z[0]) < 0;
  return { plane, to2d, flip, sense: dot(n, frame.normal) < 0 ? -1 : 1 };
}

/** Rounds away the float dust a turn leaves (1.8e-31 is 0), to a nanometre. */
const clean = (v: number) => {
  const r = Math.round(v * 1e6) / 1e6;
  return Object.is(r, -0) ? 0 : r;
};

function sketchOf(
  s: CadSketch,
  name: string,
  ents: CadEntity[],
  cons: CadConstraint[],
  params: Map<string, CadParameter>,
  expr: Expressions,
  yUp: boolean,
  dropped: Counter,
): { sketch: Sketch; link: SketchLink } {
  const { plane, to2d, flip, sense } = placeSketch(s.plane.resolved!, yUp);
  const draft = new Draft({ id: "", name, plane, entities: [], constraints: [], dimensions: [] });
  /** Our id for each CADIR entity id. Curves map to the curve; their defining points are found through `points`. */
  const ids = new Map<string, Id>();
  /** A curve's start, end and centre points, by CADIR curve id, from the points' roles. */
  const points = new Map<string, { start?: Id; end?: Id; center?: Id }>();
  /** Projected curves: their points are fixed, since what they were projected from doesn't come with them. */
  const fixed = new Set<Id>();

  // Points first: lines, arcs and circles share them, as they do in Fusion.
  for (const e of ents) {
    const c = curveOf(e);
    if (c?.kind !== "point") continue;
    const p = draft.point(to2d(c.value as UV), !!e.construction);
    ids.set(e.id, p);
    for (const r of e.roles ?? []) {
      const k = r.role.kind;
      if (k === "start" || k === "end" || k === "center") points.set(r.of, { ...points.get(r.of), [k]: p });
    }
  }
  const pointAt = (curve: string, role: "start" | "end" | "center", at: UV): Id => {
    const have = points.get(curve)?.[role];
    if (have) return have;
    const p = draft.point(to2d(at), true);
    points.set(curve, { ...points.get(curve), [role]: p });
    return p;
  };

  for (const e of ents) {
    const c = curveOf(e);
    if (!c || c.kind === "point") continue;
    const construction = !!e.construction;
    const projected = e.definition.kind === "defined";
    let id: Id | null = null;
    switch (c.kind) {
      case "line": {
        const v = c.value as { start: UV; end: UV };
        id = draft.line(pointAt(e.id, "start", v.start), pointAt(e.id, "end", v.end), { construction, auto: false });
        break;
      }
      case "circle": {
        const v = c.value as { center: UV; radius: number };
        id = draft.circle(pointAt(e.id, "center", v.center), v.radius, construction);
        break;
      }
      case "arc": {
        const v = c.value as { center: UV; radius: number; start: number; end: number };
        const at = (t: number): UV => ({ u: v.center.u + v.radius * Math.cos(t), v: v.center.v + v.radius * Math.sin(t) });
        const a = pointAt(e.id, "start", at(v.start));
        const b = pointAt(e.id, "end", at(v.end));
        // BetterCad's arcs run anticlockwise from a to b; seen from behind, Fusion's anticlockwise is our clockwise.
        id = flip ? draft.arc(pointAt(e.id, "center", v.center), b, a, construction) : draft.arc(pointAt(e.id, "center", v.center), a, b, construction);
        break;
      }
      case "ellipse": {
        const v = c.value as { center: UV; major: UV; radii: [number, number]; range?: [number, number] };
        if (v.range) {
          id = splineThrough(draft, ellipseSamples(v), false, construction, to2d);
          dropped.add("an elliptical arc, now a spline through its shape");
          break;
        }
        const cen = to2d(v.center);
        const tip = to2d({ u: v.center.u + v.major.u, v: v.center.v + v.major.v });
        id = draft.ellipse(pointAt(e.id, "center", v.center), v.radii[0], v.radii[1], Math.atan2(tip[1] - cen[1], tip[0] - cen[0]), construction);
        break;
      }
      case "nurbs": {
        const n = c.value as CadNurbs;
        const pts = nurbsSamples(n);
        if (pts.length < 2) {
          dropped.add("a spline that couldn't be read");
          break;
        }
        id = splineThrough(draft, pts, !!n.periodic, construction, to2d);
        break;
      }
      default:
        dropped.add(`a sketch ${c.kind.replace(/_/g, " ")}`);
    }
    if (!id) continue;
    ids.set(e.id, id);
    if (projected) fixed.add(id);
  }

  // Projected geometry stays where Fusion solved it: its points are fixed, as nothing ties them to a body here.
  const fixedPoints = new Set<Id>();
  for (const id of fixed) {
    const e = draft.entities.find((x) => x.id === id);
    if (!e) continue;
    for (const p of e.kind === "line" ? [e.a, e.b] : e.kind === "arc" ? [e.c, e.a, e.b] : e.kind === "circle" ? [e.c] : e.kind === "spline" ? e.pts : [])
      fixedPoints.add(p);
  }
  for (const p of fixedPoints) draft.constrain({ type: "fix", p });

  // The sketch's own origin and axes, made only when a constraint uses them: Fusion's origin, fixed.
  let origin: Id | undefined;
  const axes: Partial<Record<"x" | "y", Id>> = {};
  const frameRef = (k: string): Id | null => {
    if (k === "origin") {
      if (!origin) {
        origin = draft.point(to2d({ u: 0, v: 0 }), true);
        draft.constrain({ type: "fix", p: origin });
      }
      return origin;
    }
    if (k === "x_axis" || k === "y_axis") {
      const a = k === "x_axis" ? "x" : "y";
      if (!axes[a]) {
        const end = a === "x" ? { u: 10, v: 0 } : { u: 0, v: 10 };
        const o = frameRef("origin")!;
        const tip = draft.point(to2d(end), true);
        draft.constrain({ type: "fix", p: tip });
        axes[a] = draft.line(o, tip, { construction: true, auto: false });
      }
      return axes[a];
    }
    return null;
  };
  const ref = (o: Operand | string | undefined): Id | null => {
    if (!o) return null;
    if (typeof o === "string") return ids.get(o) ?? null;
    if (o.kind === "entity") return ids.get(o.value as string) ?? null;
    if (o.kind === "frame") return frameRef((o.value as { kind: string } | undefined)?.kind ?? "");
    return null;
  };
  const kindOf = (id: Id) => draft.entities.find((e) => e.id === id)?.kind;

  // Fusion keeps a size twice, once for its label and once for what it measures: the same relation both times.
  const seen = new Set<string>();
  for (const c of cons) {
    const r = c.relation;
    const key = JSON.stringify(r);
    if (seen.has(key)) continue;
    seen.add(key);
    const v = (r.value ?? {}) as Record<string, unknown>;
    const pair = (): [Id, Id] | null => {
      const a = ref(v.a as Operand);
      const b = ref(v.b as Operand);
      return a && b && a !== b ? [a, b] : null;
    };
    const add = (k: Constraint extends infer K ? (K extends Constraint ? Omit<K, "id"> : never) : never) => draft.constrain(k);
    let ok = true;
    switch (r.kind) {
      case "coincident": {
        const p = pair();
        if (!p) {
          ok = false;
          break;
        }
        const [a, b] = p;
        const ka = kindOf(a);
        const kb = kindOf(b);
        if (ka === "point" && kb === "point") add({ type: "coincident", a, b });
        else if (ka === "point") add({ type: "pointOn", p: a, e: b });
        else if (kb === "point") add({ type: "pointOn", p: b, e: a });
        else ok = false;
        break;
      }
      case "horizontal":
      case "vertical": {
        const a = ref(v.a as Operand);
        const b = ref(v.b as Operand | undefined);
        if (!a) ok = false;
        else if (b && kindOf(a) === "point" && kindOf(b) === "point") add({ type: r.kind, e: a, b });
        else if (kindOf(a) === "line") add({ type: r.kind, e: a });
        else ok = false;
        break;
      }
      case "parallel":
      case "perpendicular":
      case "collinear":
      case "tangent":
      case "curvature":
      case "concentric": {
        const p = pair();
        if (p) add({ type: r.kind, a: p[0], b: p[1] });
        else ok = false;
        break;
      }
      case "equal": {
        const m = ((v.members as Operand[]) ?? []).map(ref);
        if (m.length < 2 || m.some((x) => !x)) {
          ok = false;
          break;
        }
        for (let i = 1; i < m.length; i++) add({ type: "equal", a: m[0]!, b: m[i]! });
        break;
      }
      case "midpoint": {
        const p = ref(v.point as string);
        const line = ref(v.of as Operand);
        if (p && line && kindOf(line) === "line") add({ type: "midpoint", p, line });
        else ok = false;
        break;
      }
      case "symmetric": {
        const p = pair();
        const line = ref(v.about as Operand);
        if (p && line && kindOf(line) === "line") add({ type: "symmetric", a: p[0], b: p[1], line });
        else ok = false;
        break;
      }
      case "fixed": {
        const e = ref(v.of as Operand);
        const pts = e ? pointsOf(draft, e) : [];
        if (pts.length) for (const p of pts) add({ type: "fix", p });
        else ok = false;
        break;
      }
      case "distance": {
        const p = pair();
        if (!p) {
          ok = false;
          break;
        }
        const along = (v.along as { kind?: string } | undefined)?.kind;
        const kind: DimensionKind = along === "horizontal" ? "distanceX" : along === "vertical" ? "distanceY" : "distance";
        // A horizontal size in Fusion's frame is a vertical one in ours when the plane turned the sketch a quarter turn.
        const k = kind === "distance" ? kind : turned(kind, to2d);
        size(k, distanceRefs(k, p), v.value as CadDimension);
        break;
      }
      case "length": {
        const of = ((v.of as string[]) ?? []).map((x) => ids.get(x));
        if (of.length === 1 && of[0] && kindOf(of[0]) === "line") size("length", [of[0]], v.value as CadDimension);
        else ok = false;
        break;
      }
      case "radial": {
        const e = ref(v.of as string);
        if (e && (kindOf(e) === "circle" || kindOf(e) === "arc")) size(v.measure === "diameter" ? "diameter" : "radius", [e], v.value as CadDimension);
        else ok = false;
        break;
      }
      case "angle": {
        const between = v.between as { kind: string; value?: Operand[] } | undefined;
        const ls = between?.kind === "between" ? (between.value ?? []).map(ref) : [];
        if (ls.length === 2 && ls.every((l) => l && kindOf(l) === "line")) size("angle", ls as Id[], v.value as CadDimension, true);
        else ok = false;
        break;
      }
      default:
        ok = false;
    }
    if (!ok) dropped.add(`a sketch ${r.kind.replace(/_/g, " ")} constraint`);
  }

  /**
   * BetterCad measures a distance from a point (or a circle's centre) to a point or a line, in that order. Fusion also
   * measures from a line, and between two parallel lines: from one line's end to the other line is the same size.
   * Across and Up sizes run between points, so a line stands for its first end.
   */
  function distanceRefs(kind: DimensionKind, [a, b]: [Id, Id]): Id[] {
    const lineEnd = (id: Id) => {
      const e = draft.entities.find((x) => x.id === id);
      return e?.kind === "line" ? e.a : id;
    };
    if (kind !== "distance") return [lineEnd(a), lineEnd(b)];
    const la = kindOf(a) === "line";
    const lb = kindOf(b) === "line";
    if (la && lb) return [lineEnd(b), a];
    if (la) return [b, a];
    return [a, b];
  }

  function size(kind: DimensionKind, refs: Id[], value: CadDimension | undefined, angle = false) {
    const p = value && value.kind !== "literal" ? params.get(value.value as string) : undefined;
    const unit: ParamUnit = angle ? "deg" : "mm";
    const raw = p ? (p.value?.kind === "number" ? (p.value.value ?? 0) : 0) : value?.kind === "literal" ? (value.value ?? 0) : 0;
    const n = Math.abs(angle ? raw * DEG : raw);
    let expression = p ? expr.of(p, unit) : `${Math.round(n * 1000) / 1000}`;
    if (value?.kind === "negated" || /^\s*-/.test(expression)) expression = `${Math.round(n * 1000) / 1000}`;
    draft.dimension(kind, refs, n, { expression, ...(p ? { name: p.name } : {}) });
  }

  return { sketch: draft.done().sketch, link: { fusion: s.id, ids, sense } };
}

/** Each feature's place on Fusion's timeline. */
function timeline(d: Decoded): Map<string, number> {
  const t = (d.design.containers ?? []).find((c) => c.value?.kind === "timeline");
  const ids = (t?.value?.members ?? []).filter((m) => m.kind === "feature").map((m) => m.value ?? "");
  return new Map(ids.map((id, i) => [id, i]));
}

/** A horizontal (Across) or vertical (Up) size, as it reads once Fusion's sketch axes are laid on ours. */
function turned(kind: "distanceX" | "distanceY", to2d: (p: UV) => Vec2): DimensionKind {
  const o = to2d({ u: 0, v: 0 });
  const u = to2d({ u: 1, v: 0 });
  const acrossStaysAcross = Math.abs(u[0] - o[0]) > Math.abs(u[1] - o[1]);
  if (acrossStaysAcross) return kind;
  return kind === "distanceX" ? "distanceY" : "distanceX";
}

function curveOf(e: CadEntity): PlanarCurve | null {
  if (e.definition.kind === "free") return e.definition.value;
  return e.definition.value?.solved ?? null;
}

function pointsOf(draft: Draft, id: Id): Id[] {
  const e = draft.entities.find((x) => x.id === id);
  if (!e) return [];
  if (e.kind === "point") return [e.id];
  if (e.kind === "line") return [e.a, e.b];
  if (e.kind === "circle") return [e.c];
  if (e.kind === "arc") return [e.c, e.a, e.b];
  return [];
}

function splineThrough(draft: Draft, pts: UV[], closed: boolean, construction: boolean, to2d: (p: UV) => Vec2): Id {
  const ring = closed && pts.length > 2 ? pts.slice(0, -1) : pts;
  return draft.spline(
    ring.map((p) => to2d(p)),
    closed,
    construction,
  );
}

function ellipseSamples(v: { center: UV; major: UV; radii: [number, number]; range?: [number, number] }, n = 16): UV[] {
  const [t0, t1] = v.range ?? [0, 2 * Math.PI];
  const minor = { u: -v.major.v, v: v.major.u };
  return Array.from({ length: n + 1 }, (_, i) => {
    const t = t0 + ((t1 - t0) * i) / n;
    const a = v.radii[0] * Math.cos(t);
    const b = v.radii[1] * Math.sin(t);
    return { u: v.center.u + v.major.u * a + minor.u * b, v: v.center.v + v.major.v * a + minor.v * b };
  });
}

/**
 * Points along a NURBS curve, for a BetterCad spline through them: BetterCad's splines pass through their points, where
 * a NURBS is pulled towards its poles, so the shape is sampled (de Boor, rational when weighted) rather than copied.
 */
export function nurbsSamples(n: CadNurbs, per = 4): UV[] {
  const pts = n.poles.kind === "rational" ? n.poles.points.map((p) => p.point) : n.poles.points;
  const w = n.poles.kind === "rational" ? n.poles.points.map((p) => p.weight) : pts.map(() => 1);
  const k = n.knots;
  const p = n.degree;
  if (!pts.length || k.length !== pts.length + p + 1) return [];
  const t0 = k[p]!;
  const t1 = k[k.length - p - 1]!;
  const count = Math.max(2, Math.min(64, (pts.length - 1) * per + 1));
  const at = (t: number): UV => {
    let s = p;
    while (s < pts.length - 1 && t >= k[s + 1]!) s++;
    const d = Array.from({ length: p + 1 }, (_, j) => {
      const q = pts[s - p + j]!;
      const wj = w[s - p + j]!;
      return [q.u * wj, q.v * wj, wj];
    });
    for (let r = 1; r <= p; r++)
      for (let j = p; j >= r; j--) {
        const i = s - p + j;
        const den = k[i + p - r + 1]! - k[i]!;
        const a = den === 0 ? 0 : (t - k[i]!) / den;
        d[j] = d[j]!.map((x, m) => (1 - a) * d[j - 1]![m]! + a * x);
      }
    const [x, y, ww] = d[p]!;
    return { u: x! / ww!, v: y! / ww! };
  };
  return Array.from({ length: count }, (_, i) => at(t0 + ((t1 - t0) * i) / (count - 1)));
}
