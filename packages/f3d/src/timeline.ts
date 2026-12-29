import type { Id, Sketch, Vec2 } from "@bettercad/sketch";
import { regions, type Profile } from "@bettercad/sketch";
import type { CadDimension, CadParameter, Decoded, Feature } from "./cadir";
import type { Converted } from "./convert";
import { placeComponents } from "./components";
import { placeNumber } from "@bettercad/kernel/document";

/**
 * Release 2 of Fusion files (#1051): Fusion's own steps as BetterCad steps, driven by the sketches that came across, so
 * changing a sketch or a parameter changes the bodies. Pure: this only plans the steps. The importer builds them and
 * keeps them only when every body comes out as Fusion made it (same count, same volumes); otherwise the exact bodies
 * stay as they were in release 1, so nothing comes in wrong.
 */

export type PlannedStep = (
  PlannedExtrude | PlannedRevolve | PlannedFinish | PlannedShell | PlannedCoil | PlannedPrimitive | PlannedCombine | PlannedPattern
) & {
  /** Fusion's id for the step it came from, so a later pattern can name it. */
  from?: string;
};

/**
 * Fusion's rectangular or circular pattern of features (their cuts and joins made again) or of bodies (copied whole).
 * Only runs along the world's axes, and circles round a fixed axis; runs go one way or both (Symmetric), and copies
 * may be left out (#1072), numbered as Pattern's `placeNumber` counts them.
 */
export interface PlannedPattern {
  kind: "pattern";
  name: string;
  of: "features" | "bodies";
  /** Fusion step ids (features) or body ids (bodies). */
  sources: string[];
  layout:
    | {
        kind: "rect";
        dir1: "x" | "y" | "z";
        count1: number;
        spacing1: number;
        dir2: "x" | "y" | "z";
        count2: number;
        spacing2: number;
        both1?: boolean;
        both2?: boolean;
      }
    | { kind: "circle"; count: number; angle: number; both?: boolean; axis: { origin: [number, number, number]; dir: [number, number, number] } };
  /** Fusion's ids for the bodies a pattern of bodies makes, copy by copy (none for a copy left out). */
  made: string[];
  /** Copies left out, numbered as BetterCad's Pattern numbers them (#1072). */
  skip?: number[];
  exprs?: Record<string, string>;
}

export interface PlannedCombine {
  kind: "combine";
  name: string;
  /** Fusion's body ids. */
  target: string;
  tools: string[];
  op: "join" | "cut" | "intersect";
  keepTools: boolean;
}

/** An edge as Fusion saw it, to find the same edge on the rebuilt body: a point on it and its two ends (mm, Z up). */
export interface Witness {
  point: [number, number, number];
  ends: [number, number, number][];
}

export interface PlannedFinish {
  kind: "fillet" | "chamfer";
  name: string;
  /** Radius or distance, mm. */
  size: number;
  edges: Witness[];
  exprs?: Record<string, string>;
}

/** A flat face, by a point on its plane and the plane's normal (Fusion's surface normal, which may point inward). */
export interface FaceWitness {
  origin: [number, number, number];
  normal: [number, number, number];
}

/** Fusion's shell: the body hollowed to a wall, with the faces it picked left open (none: sealed inside). */
export interface PlannedShell {
  kind: "shell";
  name: string;
  /** Wall thickness, mm. */
  size: number;
  outside: boolean;
  faces: FaceWitness[];
  /** The body, by Fusion's id, when no face is open to say which. */
  body?: string;
  exprs?: Record<string, string>;
}

/** Fusion's coil (#1073): a section wound round an axis placed in the world (mm, Z up). */
/**
 * Fusion's Box or Cylinder primitive, standing square to the world's axes: a Box or Cylinder part, joined to or cut
 * from a body with a Combine when Fusion did.
 */
export interface PlannedPrimitive {
  kind: "primitive";
  name: string;
  shape: "box" | "cylinder";
  /** Bottom centre and size along X, Y and Z, as a BetterCad part stands. */
  position: [number, number, number];
  size: [number, number, number];
  operation: "new" | "join" | "cut";
  body?: string;
  targets: string[];
}

export interface PlannedCoil {
  kind: "coil";
  name: string;
  frame: { origin: [number, number, number]; x: [number, number, number]; normal: [number, number, number] };
  diameter: number;
  turns: number;
  height: number;
  section: "circle" | "square";
  size: number;
  hand: "right" | "left";
  operation: "new" | "join" | "cut";
  body?: string;
  targets: string[];
  exprs?: Record<string, string>;
}

/** Fusion's revolve of sketch shapes round an origin axis or a sketch line, as a solid or a surface. */
export interface PlannedRevolve {
  kind: "revolve";
  name: string;
  sketch: number;
  seeds: Vec2[];
  /** Our id for the sketch line it turns round, or the world axis through the origin. */
  axis: { line: string } | { origin: "X" | "Y" | "Z" };
  /** Degrees, all the way round when 360; centred on the sketch when symmetric. */
  angle: number;
  symmetric?: true;
  surface?: true;
  /** For a surface turned from open lines: our ids for them. */
  lines?: string[];
  operation: "new" | "join" | "cut";
  body?: string;
  targets: string[];
  exprs?: Record<string, string>;
}

export interface PlannedExtrude {
  kind: "extrude";
  /** Fusion's name for the step ("Extrude3"). */
  name: string;
  /** Which of Converted.sketches it extrudes. */
  sketch: number;
  seeds: Vec2[];
  direction: "one" | "two" | "symmetric";
  distance: number;
  distance2?: number;
  /** Through all. */
  all?: boolean;
  startOffset?: number;
  /** Degrees each side leans in. */
  taper?: number;
  /** A wall along the outlines instead of the filled shapes, and how thick (#1061). */
  thin?: "inside" | "outside" | "centre";
  thickness?: number;
  /** For a thin wall or a surface on open lines: our ids for them. */
  lines?: string[];
  /** A surface (Fusion's sheet extrude): walls with no ends, a body of its own. */
  surface?: true;
  operation: "new" | "join" | "cut";
  /** Fusion's body for a new body, or the bodies it joins or cuts, by Fusion's body id. */
  body?: string;
  targets: string[];
  /** Expressions for fields a parameter drives, as BetterCad keeps them. */
  exprs?: Record<string, string>;
}

export interface Plan {
  steps: PlannedStep[];
  /** Fusion's id for every body that is left at the end, with its name. */
  bodies: { id: string; name: string }[];
  /** Fusion's components below the top one, parents first: their names and the bodies they hold. */
  components?: { id: string; name: string; parent?: string; bodies: string[] }[];
}

/** Why the steps can't be rebuilt, in plain words, or the plan. */
export type Planned = { plan: Plan } | { reason: string };

const DEG = 180 / Math.PI;

export function planSteps(raw: Decoded, c: Converted): Planned {
  const { decoded: d, repeated, bodyPrefix } = placeComponents(raw);
  const params = new Map((d.design.parameters ?? []).map((p) => [p.id, p]));
  const sketchIndex = new Map(c.links.map((l, i) => [l.fusion, i]));
  const sketchOwner = new Map((d.design.sketches ?? []).map((s) => [s.owner, s.id]));
  const order = new Map<string, number>();
  for (const t of d.design.containers ?? [])
    if (t.value?.kind === "timeline") (t.value.members ?? []).forEach((m, i) => m.kind === "feature" && order.set(m.value ?? "", i));
  const features = [...(d.design.features ?? [])].sort((a, b) => (order.get(a.id) ?? Infinity) - (order.get(b.id) ?? Infinity));

  const marker = (d.design.containers ?? []).find((k) => k.value?.kind === "timeline")?.value?.rollback;
  if (marker && marker.kind !== "end") return { reason: "its timeline marker isn't at the end, so some steps aren't in its bodies" };
  const steps: PlannedStep[] = [];
  // Fusion numbers each component's new bodies on its own: entity#1, #2… after the component's prefix.
  const counts = new Map<string, number>();
  const bodyIn = (f: Feature) => () => {
    const prefix = (f.component && bodyPrefix.get(f.component)) || "f3d:brep:entity#";
    const n = (counts.get(prefix) ?? 0) + 1;
    counts.set(prefix, n);
    return `${prefix}${n}`;
  };
  for (const f of features) {
    if (isSuppressed(f)) continue;
    const kind = f.definition?.operation?.kind ?? "step";
    if (f.component && repeated.has(f.component))
      return { reason: `${f.name ?? "a step"} is in a component placed more than once, which BetterCad can't rebuild yet` };
    // A new component, or joints and rigid groups: the bodies stand where Fusion's occurrences put them already.
    if (kind === "place" || kind === "joint" || kind === "rigid_group") continue;
    if (kind === "sketch" || kind === "datum") {
      if (kind === "sketch" && !sketchIndex.has(sketchOwner.get(f.id) ?? "")) return { reason: `${f.name ?? "a sketch"} didn't come across` };
      continue;
    }
    if (kind === "fillet" || kind === "chamfer") {
      const e = finishesOf(f, kind, c, params);
      if (typeof e === "string") return { reason: `${f.name ?? kind}: ${e}` };
      steps.push(...e.map((s) => ({ ...s, from: f.id })));
      continue;
    }
    // Reverse Normal only turns which side of a surface is its front; BetterCad's surfaces have no front, so the
    // shape is the same without it.
    if (kind === "native" && (f.definition?.operation?.value as { kind?: string } | undefined)?.kind === "f3d:reverse_shape") continue;
    if (kind === "primitive") {
      const e = primitiveOf(f, c, params, bodyIn(f));
      if (typeof e === "string") return { reason: `${f.name ?? "a primitive"}: ${e}` };
      steps.push({ ...e, from: f.id });
      continue;
    }
    if (kind === "helical_sweep") {
      const e = coilOf(f, c, params, bodyIn(f));
      if (typeof e === "string") return { reason: `${f.name ?? "a coil"}: ${e}` };
      steps.push({ ...e, from: f.id });
      continue;
    }
    if (kind === "shell") {
      const e = shellOf(f, c, params);
      if (typeof e === "string") return { reason: `${f.name ?? "a shell"}: ${e}` };
      steps.push({ ...e, from: f.id });
      continue;
    }
    if (kind === "combine") {
      const e = combineOf(f);
      if (typeof e === "string") return { reason: `${f.name ?? "a combine"}: ${e}` };
      steps.push({ ...e, from: f.id });
      continue;
    }
    if (kind === "pattern") {
      const e = patternOf(f, c, params, bodyIn(f));
      if (typeof e === "string") return { reason: `${f.name ?? "a pattern"}: ${e}` };
      steps.push(...e.map((s) => ({ ...s, from: f.id })));
      continue;
    }
    if (kind === "revolve") {
      const e = revolveOf(f, c, sketchIndex, params, bodyIn(f));
      if (typeof e === "string") return { reason: `${f.name ?? "a revolve"}: ${e}` };
      steps.push({ ...e, from: f.id });
      continue;
    }
    if (kind !== "extrude") return { reason: `BetterCad can't rebuild Fusion's ${kind.replace(/_/g, " ")} steps yet` };
    const e = extrudeOf(f, c, sketchIndex, params, bodyIn(f));
    if (typeof e === "string") return { reason: `${f.name ?? "an extrude"}: ${e}` };
    steps.push(...e.map((s) => ({ ...s, from: f.id })));
  }
  if (!steps.length) return { reason: "it has no steps to rebuild" };
  const bodies = d.bodies.filter((b) => (b.kind as string | undefined) === "solid" || b.kind === undefined).map((b) => ({ id: b.id, name: b.name ?? "" }));
  const components = componentsOf(d);
  return { plan: { steps, bodies, ...(components.length ? { components } : {}) } };
}

/** Fusion's components below the top one, parents first, each with the bodies it holds. */
function componentsOf(d: Decoded): NonNullable<Plan["components"]> {
  const products = d.products ?? [];
  const proto = new Map((d.occurrences ?? []).map((o) => [o.id, o.prototype]));
  const children = new Map(products.map((p) => [p.id, (p.occurrences ?? []).map((o) => proto.get(o)).filter((x): x is string => !!x)]));
  const placed = new Set([...children.values()].flat());
  const byId = new Map(products.map((p) => [p.id, p]));
  const out: NonNullable<Plan["components"]> = [];
  const walk = (id: string, parent?: string) => {
    for (const k of children.get(id) ?? []) {
      const p = byId.get(k);
      if (!p || out.some((o) => o.id === k)) continue;
      out.push({ id: k, name: p.source_name || `Component ${out.length + 1}`, ...(parent ? { parent } : {}), bodies: p.bodies ?? [] });
      walk(k, k);
    }
  };
  for (const p of products) if (!placed.has(p.id)) walk(p.id);
  return out;
}

function isSuppressed(f: Feature): boolean {
  const s = (f as { suppressed?: { kind?: string; value?: unknown } }).suppressed;
  return s?.kind === "literal" && s.value === true;
}

interface Picked {
  target: { kind: string; value?: { sketch?: string; region?: { outer: { entity: string }[]; holes: { entity: string }[][] } } };
  resolved?: { kind: string; value: string }[];
}

/**
 * The shapes a step sweeps: regions of one sketch, by the curves round them, or (where `linesOk`) open lines and arcs
 * Fusion names one by one. Each region's seed, and its outline corners to tell shapes that touch from ones apart.
 */
function profilePicks(
  v: Record<string, any>, // eslint-disable-line @typescript-eslint/no-explicit-any
  c: Converted,
  sketchIndex: Map<string, number>,
  linesOk: boolean,
): { si: number; link: Converted["links"][number]; seeds: Vec2[]; rings: Set<string>[]; lines?: Id[]; onLines: boolean } | string {
  // The shapes: each pick is a region of one sketch, by the curves round it.
  const allPicks = ((v.profile?.picks?.value ?? []) as Picked[]).map((p) => p.target);
  // A thin wall can stand on open lines and arcs instead (#1061): Fusion names each one.
  const onLines = linesOk && allPicks.length > 0 && allPicks.every((p) => p.kind === "sketch_entity");
  const picks = onLines ? [] : allPicks;
  let lines: Id[] | undefined;
  let si: number | undefined;
  if (onLines) {
    const names = allPicks.map((p) => p.value as unknown as string);
    si = c.links.findIndex((l) => names.every((x) => l.ids.has(x)));
    if (si < 0) return "the lines it runs along didn't all come across from one sketch";
    lines = names.map((x) => c.links[si!]!.ids.get(x)!);
  } else {
    if (!picks.length || picks.some((p) => p.kind !== "sketch_region" && p.kind !== "sketch")) return "it sweeps something other than sketch shapes";
    // A whole sketch picked means every shape in it.
    const sketches = new Set(picks.map((p) => (p.kind === "sketch" ? (p.value as unknown as string) : p.value?.sketch)));
    if (sketches.size !== 1) return "it sweeps shapes from more than one sketch";
    si = sketchIndex.get([...sketches][0] ?? "");
  }
  if (si === undefined) return "its sketch didn't come across";
  const link = c.links[si]!;
  const sketch = c.sketches[si]!.sketch;
  const all = regions(sketch, { split: true });
  const seeds: Vec2[] = [];
  /** Each shape's outline corners, to tell shapes that touch along an edge from ones apart. */
  const rings: Set<string>[] = [];
  const shapes = picks.some((p) => p.kind === "sketch") ? all.map((pr) => ({ pr })) : picks.map((p) => ({ p }));
  for (const s of shapes) {
    if ("pr" in s) {
      seeds.push(seedIn(s.pr, sketch));
      rings.push(new Set(s.pr.points.map(([x, y]) => `${x.toFixed(4)},${y.toFixed(4)}`)));
      continue;
    }
    const r = s.p.value!.region!;
    const outer = r.outer.map((x) => link.ids.get(x.entity));
    const holes = r.holes.map((h) => h.map((x) => link.ids.get(x.entity)));
    if (outer.some((x) => !x) || holes.some((h) => h.some((x) => !x))) return "a curve round one of its shapes didn't come across";
    const pr = matchRegion(all, outer as Id[], holes as Id[][]);
    if (!pr) return "one of its shapes couldn't be found in the sketch";
    seeds.push(seedIn(pr, sketch));
    rings.push(new Set(pr.points.map(([x, y]) => `${x.toFixed(4)},${y.toFixed(4)}`)));
  }

  return { si, link, seeds, rings, ...(lines ? { lines } : {}), onLines };
}

function revolveOf(
  f: Feature,
  c: Converted,
  sketchIndex: Map<string, number>,
  params: Map<string, CadParameter>,
  newBody: () => string,
): PlannedRevolve | string {
  const v = (f.definition?.operation?.value ?? {}) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  const out = v.output?.body ?? {};
  if (out.kind !== "solid" && out.kind !== "sheet" && out.kind !== undefined) return "it makes a kind of body BetterCad can't rebuild yet";
  const sheet = out.kind === "sheet";
  const picked = profilePicks(v, c, sketchIndex, sheet);
  if (typeof picked === "string") return picked;
  const { si, link, seeds, lines } = picked;

  // What it turns round: a sketch line, or one of the origin's axes.
  const ax = v.axis ?? {};
  const targets0 = ((ax.inputs?.[0]?.reference?.value?.picks?.value ?? []) as Picked[]).map((p) => p.target);
  const lineName = targets0.find((x) => x.kind === "sketch_entity")?.value as unknown as string | undefined;
  let axis: PlannedRevolve["axis"];
  let turn = 1;
  if (lineName) {
    const id = link.ids.get(lineName);
    if (!id) return "the line it turns round didn't come across";
    axis = { line: id };
  } else {
    const r = ax.resolved as { origin?: P3; direction?: P3 } | undefined;
    if (!r?.origin || !r.direction) return "its axis didn't come across";
    const up = (p: P3): [number, number, number] => (c.yUp ? [p.x, -p.z, p.y] : [p.x, p.y, p.z]);
    const o = up(r.origin);
    const d = up(r.direction);
    const k = d.findIndex((n) => Math.abs(Math.abs(n) - 1) < 1e-9);
    if (k < 0 || o.some((n, j) => j !== k && Math.abs(n) > 1e-9)) return "it turns round an axis BetterCad can't rebuild yet";
    axis = { origin: (["X", "Y", "Z"] as const)[k]! };
    turn = Math.sign(d[k]!);
  }

  const span = v.span ?? {};
  let angle: number;
  let symmetric = false;
  let exprs: Record<string, string> | undefined;
  if (span.kind === "full") angle = 360;
  else {
    const a = dimension(span.amount as CadDimension, params, c);
    if (!a) return "its angle can't be read";
    const deg = Math.abs(a.value) * DEG;
    if (span.kind === "symmetric") {
      symmetric = true;
      angle = span.measure === "total" || span.measure?.kind === "total" ? deg : deg * 2;
    } else if (span.kind === "one_side" || span.kind === "angle" || span.kind === "amount") {
      angle = deg;
      // BetterCad turns one way only: Fusion's other way round keeps exact bodies.
      if (angle < 360 - 1e-9 && (turn * Math.sign(a.value || 1) < 0 || v.direction?.reversed?.value === true))
        return "it turns the other way round, which BetterCad can't rebuild yet";
      if (a.expr && !c.yUp) exprs = { angle: a.expr };
    } else return "its angle is set a way BetterCad can't rebuild yet";
  }
  if (!(angle > 0) || angle > 360 + 1e-9) return "its angle isn't one BetterCad can rebuild";

  const b = v.output?.boolean ?? {};
  let operation: PlannedRevolve["operation"];
  let targets: string[] = [];
  if (b.kind === "new_body") operation = "new";
  else if (b.kind === "apply" && (b.op?.kind === "join" || b.op?.kind === "cut")) {
    operation = b.op.kind;
    targets = ((b.targets?.picks?.value ?? []) as Picked[]).flatMap((p) => (p.resolved ?? []).filter((r) => r.kind === "body").map((r) => r.value));
    if (!targets.length) return "it doesn't say which body it changes";
  } else return "it makes or changes bodies in a way BetterCad can't rebuild yet";
  if (sheet && operation !== "new") return "it joins or cuts with a surface, which BetterCad can't rebuild yet";
  return {
    kind: "revolve",
    name: f.name ?? "Revolve",
    sketch: si,
    seeds,
    axis,
    angle: Math.min(360, angle),
    ...(symmetric ? { symmetric: true as const } : {}),
    ...(sheet ? { surface: true as const } : {}),
    ...(lines ? { lines } : {}),
    operation,
    ...(operation === "new" ? { body: newBody() } : {}),
    targets,
    ...(exprs ? { exprs } : {}),
  };
}

function extrudeOf(
  f: Feature,
  c: Converted,
  sketchIndex: Map<string, number>,
  params: Map<string, CadParameter>,
  newBody: () => string,
): PlannedExtrude[] | string {
  const v = (f.definition?.operation?.value ?? {}) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  const out = v.output?.body ?? {};
  if (out.kind !== "solid" && out.kind !== "thin" && out.kind !== "sheet") return "it makes a kind of body BetterCad can't rebuild yet";
  const sheet = out.kind === "sheet";
  if (v.direction?.kind !== "profile_normal") return "it runs along something other than the sketch's normal";

  const picked = profilePicks(v, c, sketchIndex, out.kind === "thin" || sheet);
  if (typeof picked === "string") return picked;
  const { si, link, seeds, rings, lines, onLines } = picked;

  // How far: Fusion gives the two ends along the normal (reversed or not), and where it starts from.
  const n = (v.direction.reversed?.value === true ? -1 : 1) * link.sense;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const amount = (x: any): { value: number; expr?: string } | "all" | null => {
    if (!x || x.kind === "at_origin") return { value: 0 };
    if (x.kind === "through_all") return "all";
    if (x.kind !== "amount") return null;
    return dimension(x.value as CadDimension, params, c);
  };
  let lo: number;
  let hi: number;
  let exprs: Record<string, string> | undefined;
  let direction: PlannedExtrude["direction"] = "one";
  let distance: number;
  let distance2: number | undefined;
  let through = false;
  let startOffset = 0;
  if (v.origin?.kind === "offset") {
    const o = dimension(v.origin.value as CadDimension, params, c);
    if (!o) return "it starts at an offset BetterCad can't read";
    startOffset = o.value * link.sense;
  } else if (v.origin?.kind !== "profile_plane") return "it starts from a face or a point, which BetterCad can't rebuild yet";

  const span = v.span ?? {};
  if (span.kind === "symmetric") {
    const a = dimension(span.amount as CadDimension, params, c);
    if (!a) return "its distance can't be read";
    const total = span.measure?.kind === "total" || span.measure === "total";
    direction = "symmetric";
    distance = Math.abs(total ? a.value : a.value * 2);
    if (a.expr && total) exprs = { distance: a.expr };
  } else if (span.kind === "between") {
    const end = amount(span.end);
    const start = amount(span.start);
    if (end === null || start === null) return "it runs up to a face or a point, which BetterCad can't rebuild yet";
    if (end === "all" || start === "all") {
      through = true;
      direction = end === "all" && start === "all" ? "symmetric" : "one";
      distance = n * (end === "all" ? 1 : -1);
    } else {
      [lo, hi] = [n * start.value, n * end.value].sort((a, b) => a - b) as [number, number];
      if (Math.abs(lo) < 1e-9) {
        distance = hi;
        if (end.expr && start.value === 0) exprs = { distance: n < 0 ? `-(${end.expr})` : end.expr };
      } else if (Math.abs(hi) < 1e-9) {
        distance = lo;
        if (end.expr && start.value === 0) exprs = { distance: n < 0 ? `-(${end.expr})` : end.expr };
      } else if (lo < 0 && hi > 0) {
        direction = Math.abs(lo + hi) < 1e-9 ? "symmetric" : "two";
        distance = direction === "symmetric" ? hi - lo : hi;
        if (direction === "two") distance2 = -lo;
      } else {
        // Both ends on one side: it starts off the plane.
        startOffset += lo;
        distance = hi - lo;
      }
    }
  } else return "its extent isn't one BetterCad can rebuild yet";

  const draft = v.draft as { end?: CadDimension; start?: CadDimension } | null | undefined;
  let taper: number | undefined;
  if (draft?.start) return "it tapers each side on its own, which BetterCad can't rebuild yet";
  if (draft?.end) {
    const t = dimension(draft.end, params, c);
    if (!t) return "its taper can't be read";
    taper = t.value * DEG;
  }

  // Thin (#1061): a wall along the shapes' outlines, inside, outside or centred on them.
  let thin: { side: "inside" | "outside" | "centre"; thickness: number; expr?: string } | undefined;
  if (out.kind === "thin") {
    if (out.start) return "its wall goes a different way at each side, which BetterCad can't rebuild yet";
    const k = out.thickness ?? {};
    // On open lines Fusion says left or right of them; BetterCad's inside is their left as they run.
    const said = k.kind === "symmetric" ? "centre" : k.value?.side?.kind;
    const flip = link.sense < 0;
    const side = said === "left" ? (flip ? "outside" : "inside") : said === "right" ? (flip ? "inside" : "outside") : said;
    if (side !== "inside" && side !== "outside" && side !== "centre") return "its wall's side isn't one BetterCad can rebuild yet";
    const d = dimension((k.kind === "symmetric" ? k.value : k.value?.value) as CadDimension, params, c);
    if (!d || !(d.value > 0)) return "its wall's thickness can't be read";
    thin = { side, thickness: d.value };
    if (d.expr) exprs = { ...exprs, thickness: d.expr };
  }

  const b = v.output?.boolean ?? {};
  let operation: PlannedExtrude["operation"];
  let targets: string[] = [];
  // Fusion makes a body of each separate piece a new-body extrude makes: shapes that share no curve are apart.
  let groups: number[][] = [seeds.map((_, i) => i)];
  if (b.kind === "new_body") {
    operation = "new";
    if (!onLines) groups = apart(rings);
  } else if (b.kind === "apply" && (b.op?.kind === "join" || b.op?.kind === "cut")) {
    operation = b.op.kind;
    targets = ((b.targets?.picks?.value ?? []) as Picked[]).flatMap((p) => (p.resolved ?? []).filter((r) => r.kind === "body").map((r) => r.value));
    if (!targets.length) return "it doesn't say which body it changes";
  } else return "it makes or changes bodies in a way BetterCad can't rebuild yet";
  if (sheet && operation !== "new") return "it joins or cuts with a surface, which BetterCad can't rebuild yet";

  return groups.map((g) => ({
    kind: "extrude" as const,
    name: f.name ?? "Extrude",
    sketch: si,
    seeds: g.map((i) => seeds[i]!),
    direction,
    distance: distance!,
    ...(distance2 !== undefined ? { distance2 } : {}),
    ...(through ? { all: true } : {}),
    ...(Math.abs(startOffset) > 1e-9 ? { startOffset } : {}),
    ...(taper ? { taper } : {}),
    ...(thin ? { thin: thin.side, thickness: thin.thickness } : {}),
    ...(lines ? { lines } : {}),
    ...(sheet ? { surface: true as const } : {}),
    operation,
    ...(operation === "new" ? { body: newBody() } : {}),
    targets,
    ...(exprs ? { exprs } : {}),
  }));
}

/** The picked shapes in groups that touch along an edge (two corners in common), each group in pick order. */
function apart(rings: Set<string>[]): number[][] {
  const group = rings.map((_, i) => i);
  const find = (i: number): number => (group[i] === i ? i : (group[i] = find(group[i]!)));
  for (let i = 0; i < rings.length; i++)
    for (let j = i + 1; j < rings.length; j++) if ([...rings[i]!].filter((k) => rings[j]!.has(k)).length >= 2) group[find(j)] = find(i);
  const out = new Map<number, number[]>();
  rings.forEach((_, i) => out.set(find(i), [...(out.get(find(i)) ?? []), i]));
  return [...out.values()];
}

/** A size's value (mm, or radians for angles) and, when a user parameter drives it, its expression. */
function dimension(x: CadDimension | undefined, params: Map<string, CadParameter>, c: Converted): { value: number; expr?: string } | null {
  if (!x) return null;
  if (x.kind === "literal") return { value: Number(x.value) };
  const p = params.get(x.value as string);
  if (!p) return null;
  const raw = p.value?.kind === "number" ? Number(p.value.value ?? 0) : NaN;
  if (!Number.isFinite(raw)) return null;
  const sign = x.kind === "negated" ? -1 : 1;
  // A user parameter used as it is is named; a model one (d4) gives its expression when that names others.
  const expr = c.params.some((q) => q.name === p.name) ? p.name : c.expressions.linked(p);
  return { value: sign * raw, ...(expr ? { expr: sign < 0 ? `-(${expr})` : expr } : {}) };
}

/** The region whose outline is exactly these curves, and whose holes are these. */
function matchRegion(all: Profile[], outer: Id[], holes: Id[][]): Profile | null {
  const key = (ids: Iterable<Id>) => [...new Set(ids)].sort().join(",");
  const want = key(outer);
  const wantHoles = holes.map(key).sort().join("|");
  const found = all.filter((pr) => key(pr.edges.map((e) => e.id)) === want);
  return (
    found.find(
      (pr) =>
        pr.holes
          .map((h) => key(h.edges.map((e) => e.id)))
          .sort()
          .join("|") === wantHoles,
    ) ??
    found[0] ??
    null
  );
}

/** A point inside the region and out of its holes. */
function seedIn(pr: Profile, _s: Sketch): Vec2 {
  const xs = pr.points.map((p) => p[0]);
  const ys = pr.points.map((p) => p[1]);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  for (let n = 1; n <= 32; n *= 2)
    for (let i = 0; i < n; i++)
      for (let j = 0; j < n; j++) {
        const p: Vec2 = [x0 + ((i + 0.5) / n) * (x1 - x0), y0 + ((j + 0.5) / n) * (y1 - y0)];
        if (inside(p, pr.points) && !pr.holes.some((h) => inside(p, h.points))) return p;
      }
  return pr.points[0]!;
}

function inside(p: Vec2, poly: Vec2[]): boolean {
  let at = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i]!;
    const [xj, yj] = poly[j]!;
    if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) at = !at;
  }
  return at;
}

interface Seed {
  witness?: { point?: P3; endpoints?: P3[] };
}
type P3 = { x: number; y: number; z: number };

/**
 * Fusion's fillet or chamfer as one BetterCad step for each set of edges (each set has its own size). Only constant
 * round fillets and equal-distance chamfers come across; edges are found again on the rebuilt body by where they are.
 */
function finishesOf(f: Feature, kind: "fillet" | "chamfer", c: Converted, params: Map<string, CadParameter>): PlannedFinish[] | string {
  const v = (f.definition?.operation?.value ?? {}) as Record<string, unknown>;
  const sets = (v.sets ?? []) as Record<string, unknown>[];
  if (!sets.length) return "it has no edges";
  const corner = (v.controls as { corners?: unknown[]; limits?: unknown[] } | undefined) ?? {};
  if (corner.corners?.length || corner.limits?.length) return "it has setback corners or limits";
  const up = (p: P3): [number, number, number] => (c.yUp ? [p.x, -p.z, p.y] : [p.x, p.y, p.z]);
  const out: PlannedFinish[] = [];
  for (const s of sets) {
    if (s.kind !== undefined && s.kind !== "edges") return "it rounds faces, not edges";
    let size: CadDimension | undefined;
    if (kind === "fillet") {
      const sec = s.section as { profile?: { kind?: string }; size?: { kind?: string; value?: CadDimension } } | undefined;
      if ((sec?.profile?.kind ?? "circular") !== "circular" || sec?.size?.kind !== "radius") return "it isn't a round fillet of one radius";
      size = sec.size.value;
    } else {
      const sz = s.size as { kind?: string; value?: CadDimension | { first?: CadDimension; second?: CadDimension } } | undefined;
      if (sz?.kind === "distance") size = sz.value as CadDimension;
      else if (sz?.kind === "distances") {
        const two = sz.value as { first?: CadDimension; second?: CadDimension };
        const a = dimension(two.first, params, c);
        const b = dimension(two.second, params, c);
        if (!a || !b || Math.abs(a.value - b.value) > 1e-6) return "its two distances differ, and BetterCad chamfers are even";
        size = two.first;
      } else return "it isn't a chamfer of one distance";
    }
    const d = dimension(size, params, c);
    if (!d || !(d.value > 0)) return "its size didn't come across";
    const picks = ((s.edges as { picks?: { kind?: string; value?: unknown } } | undefined)?.picks ?? {}) as { kind?: string; value?: unknown };
    let seeds: Seed[];
    if (picks.kind === "named") seeds = (picks.value ?? []) as Seed[];
    else if (picks.kind === "rule") {
      const rule = (picks.value ?? {}) as { excluded?: unknown[]; terms?: Record<string, unknown>[] };
      if (rule.excluded?.length) return "its edges are picked a way BetterCad can't follow";
      if ((rule.terms ?? []).some((term) => (term.rule as { kind?: string } | undefined)?.kind !== "explicit"))
        return "its edges are picked by a rule BetterCad can't follow";
      seeds = (rule.terms ?? []).flatMap((term) => (term.seeds ?? []) as Seed[]);
    } else return "its edges are picked a way BetterCad can't follow";
    const edges: Witness[] = [];
    for (const seed of seeds) {
      const w = seed.witness;
      if (!w?.point) return "an edge's place didn't come across";
      edges.push({ point: up(w.point), ends: (w.endpoints ?? []).map(up) });
    }
    if (!edges.length) return "it has no edges";
    out.push({ kind, name: f.name ?? (kind === "fillet" ? "Fillet" : "Chamfer"), size: d.value, edges, ...(d.expr ? { exprs: { size: d.expr } } : {}) });
  }
  return out;
}

/**
 * Fusion's shell as BetterCad's: one wall, inside or outside, with the flat faces Fusion picked left open. Faces are
 * found again on the rebuilt body by their plane. Round open faces and walls split both ways don't come across yet.
 */
function shellOf(f: Feature, c: Converted, params: Map<string, CadParameter>): PlannedShell | string {
  const v = (f.definition?.operation?.value ?? {}) as Record<string, unknown>;
  const th = v.thickness as { kind?: string; value?: { side?: { kind?: string }; value?: CadDimension } } | undefined;
  if (th?.kind !== "one_side") return "its wall goes both ways, which BetterCad can't rebuild yet";
  const side = th.value?.side?.kind;
  if (side !== "inside" && side !== "outside") return "its wall goes a way BetterCad can't rebuild yet";
  if ((v.join as { kind?: string } | undefined)?.kind !== "sharp") return "its wall's corners are rounded, which BetterCad can't rebuild yet";
  const d = dimension(th.value?.value, params, c);
  if (!d || !(d.value > 0)) return "its wall thickness didn't come across";
  const up = (p: P3): [number, number, number] => (c.yUp ? [p.x, -p.z, p.y] : [p.x, p.y, p.z]);
  const picks = ((v.removed as { picks?: { kind?: string; value?: unknown } } | undefined)?.picks ?? {}) as { kind?: string; value?: unknown };
  let seeds: { witness?: { surface?: { kind?: string; origin?: P3; normal?: P3 } } }[] = [];
  if (picks.kind === "named") seeds = (picks.value ?? []) as typeof seeds;
  else if (picks.kind === "rule") {
    const rule = (picks.value ?? {}) as { excluded?: unknown[]; terms?: Record<string, unknown>[] };
    if (rule.excluded?.length) return "its faces are picked a way BetterCad can't follow";
    if ((rule.terms ?? []).some((term) => (term.rule as { kind?: string } | undefined)?.kind !== "explicit"))
      return "its faces are picked by a rule BetterCad can't follow";
    seeds = (rule.terms ?? []).flatMap((term) => (term.seeds ?? []) as typeof seeds);
    // Some files keep only the faces the rule found, with no terms.
    if (!seeds.length) seeds = ((rule as { resolved?: unknown[] }).resolved ?? []) as typeof seeds;
  } else if (picks.kind !== undefined) return "its faces are picked a way BetterCad can't follow";
  const faces: FaceWitness[] = [];
  for (const s of seeds) {
    const w = s.witness?.surface;
    if (w?.kind !== "plane" || !w.origin || !w.normal) return "it leaves a round face open, which BetterCad can't rebuild yet";
    faces.push({ origin: up(w.origin), normal: up(w.normal) });
  }
  const body = bodiesIn(v.bodies)[0];
  if (!faces.length && !body) return "it doesn't say which body it hollows";
  return {
    kind: "shell",
    name: f.name ?? "Shell",
    size: d.value,
    outside: side === "outside",
    faces,
    ...(body ? { body } : {}),
    ...(d.expr ? { exprs: { size: d.expr } } : {}),
  };
}

/**
 * Fusion's coil as BetterCad's Coil: placed where Fusion's frame is, with its diameter, turns and height (by turns and
 * height only, for now), a round or square section on the centre line, and no taper.
 */
function primitiveOf(f: Feature, c: Converted, params: Map<string, CadParameter>, newBody: () => string): PlannedPrimitive | string {
  const v = (f.definition?.operation?.value ?? {}) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  const shape = v.shape?.kind;
  if (shape !== "box" && shape !== "cylinder") return `BetterCad can't rebuild Fusion's ${shape ?? "unknown"} primitive yet`;
  if ((v.output?.body?.kind ?? "solid") !== "solid") return "it makes a surface, which BetterCad can't rebuild yet";
  const fr = v.placement?.resolved as { origin?: P3; x_axis?: P3; y_axis?: P3; z_axis?: P3 } | undefined;
  if (!fr?.origin || !fr.x_axis || !fr.y_axis || !fr.z_axis) return "where it sits didn't come across";
  const up = (p: P3): [number, number, number] => (c.yUp ? [p.x, -p.z, p.y] : [p.x, p.y, p.z]);
  const o = up(fr.origin);
  const axes = [up(fr.x_axis), up(fr.y_axis), up(fr.z_axis)];
  // Only frames square to the world: each axis is one of ±X, ±Y, ±Z.
  const along = axes.map((a) => a.findIndex((n) => Math.abs(Math.abs(n) - 1) < 1e-9));
  if (along.some((k) => k < 0)) return "it stands at an angle, which BetterCad can't rebuild yet";
  let lo = [...o];
  let hi = [...o];
  const reach = (axis: number, length: number) => {
    const k = along[axis]!;
    const end = o[k]! + axes[axis]![k]! * length;
    lo[k] = Math.min(lo[k]!, end);
    hi[k] = Math.max(hi[k]!, end);
  };
  if (shape === "box") {
    const sizes = ((v.shape.value?.size ?? []) as CadDimension[]).map((d) => dimension(d, params, c));
    if (sizes.length !== 3 || sizes.some((d) => !d || Math.abs(d.value) < 1e-9)) return "its sizes didn't come across";
    // Fusion's placement already stands at the corner a negative size grows from, so each size runs along its axis.
    sizes.forEach((d, k) => reach(k, Math.abs(d!.value)));
  } else {
    const height = dimension(v.shape.value?.height, params, c);
    const r = v.shape.value?.radius ?? {};
    const across = dimension(r.value, params, c);
    if (!height || !across || Math.abs(height.value) < 1e-9) return "its sizes didn't come across";
    const d = r.kind === "diameter" ? Math.abs(across.value) : 2 * Math.abs(across.value);
    reach(2, Math.abs(height.value));
    const k = along[2]!;
    lo = lo.map((n, j) => (j === k ? n : n - d / 2));
    hi = hi.map((n, j) => (j === k ? n : n + d / 2));
    if (k !== 2) return "it lies on its side, which BetterCad can't rebuild yet";
  }
  const b = v.output?.boolean ?? {};
  let operation: PlannedPrimitive["operation"] = "new";
  let targets: string[] = [];
  if (b.kind === "apply" && (b.op?.kind === "join" || b.op?.kind === "cut")) {
    operation = b.op.kind;
    targets = ((b.targets?.picks?.value ?? []) as Picked[]).flatMap((p) => (p.resolved ?? []).filter((r) => r.kind === "body").map((r) => r.value));
    // Fusion sometimes doesn't keep which body: then the rebuild takes the only one there, or gives up.
    if (targets.length > 1) return "it changes more than one body, which BetterCad can't rebuild yet";
  } else if (b.kind !== "new_body") return "it combines a way BetterCad can't rebuild yet";
  return {
    kind: "primitive",
    name: f.name ?? (shape === "box" ? "Box" : "Cylinder"),
    shape,
    position: [(lo[0]! + hi[0]!) / 2, (lo[1]! + hi[1]!) / 2, lo[2]!],
    size: [hi[0]! - lo[0]!, hi[1]! - lo[1]!, hi[2]! - lo[2]!],
    operation,
    ...(operation === "new" ? { body: newBody() } : {}),
    targets,
  };
}

function coilOf(f: Feature, c: Converted, params: Map<string, CadParameter>, newBody: () => string): PlannedCoil | string {
  const v = (f.definition?.operation?.value ?? {}) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  const helix = v.helix ?? {};
  if (helix.shape?.kind !== "helix") return "it isn't a helix BetterCad can rebuild yet";
  const law = helix.shape.value?.law ?? {};
  if (law.kind !== "height_turns") return "its size is set a way BetterCad can't rebuild yet";
  const taper = dimension(helix.shape.value?.taper?.value, params, c);
  if (taper && Math.abs(taper.value) > 1e-9) return "it tapers, which BetterCad can't rebuild yet";
  const height = dimension(law.value?.height, params, c);
  const turns = dimension(law.value?.turns, params, c);
  const start = helix.start ?? {};
  if (start.kind !== "radius") return "its size is set a way BetterCad can't rebuild yet";
  const across = dimension(start.radius?.value, params, c);
  const diameter = across && start.radius?.kind === "radius" ? { ...across, value: across.value * 2, expr: across.expr && `2 * (${across.expr})` } : across;
  const sec = v.section ?? {};
  if (sec.kind !== "generated" || sec.placement !== "center") return "its section sits off the centre line, which BetterCad can't rebuild yet";
  const shape = sec.shape?.kind;
  if (shape !== "circle" && shape !== "square") return "its section is a shape BetterCad can't rebuild yet";
  const size = dimension(shape === "circle" ? sec.shape.value?.diameter : (sec.shape.value?.side ?? sec.shape.value?.size), params, c);
  if (!height || !turns || !diameter || !size) return "its sizes didn't come across";
  const fr = helix.placement?.resolved as { origin?: P3; x_axis?: P3; z_axis?: P3 } | undefined;
  if (!fr?.origin || !fr.x_axis || !fr.z_axis) return "where it sits didn't come across";
  const up = (p: P3): [number, number, number] => (c.yUp ? [p.x, -p.z, p.y] : [p.x, p.y, p.z]);
  const hand = helix.hand?.value === "left" ? "left" : "right";
  const b = v.output?.boolean ?? {};
  if ((v.output?.body?.kind ?? "solid") !== "solid") return "it makes a surface, which BetterCad can't rebuild yet";
  let operation: PlannedCoil["operation"];
  let targets: string[] = [];
  if (b.kind === "new_body") operation = "new";
  else if (b.kind === "apply" && (b.op?.kind === "join" || b.op?.kind === "cut")) {
    operation = b.op.kind;
    targets = ((b.targets?.picks?.value ?? []) as Picked[]).flatMap((p) => (p.resolved ?? []).filter((r) => r.kind === "body").map((r) => r.value));
    if (!targets.length) return "it doesn't say which body it changes";
  } else return "it makes or changes bodies in a way BetterCad can't rebuild yet";
  const exprs: Record<string, string> = {};
  for (const [k, d] of [
    ["diameter", diameter],
    ["turns", turns],
    ["height", height],
    ["size", size],
  ] as const)
    if (d.expr) exprs[k] = d.expr;
  return {
    kind: "coil",
    name: f.name ?? "Coil",
    frame: { origin: up(fr.origin), x: up(fr.x_axis), normal: up(fr.z_axis) },
    diameter: diameter.value,
    turns: turns.value,
    height: height.value,
    section: shape,
    size: size.value,
    hand,
    operation,
    ...(operation === "new" ? { body: newBody() } : {}),
    targets,
    ...(Object.keys(exprs).length ? { exprs } : {}),
  };
}

function bodiesIn(x: unknown): string[] {
  const picks = ((x as { picks?: { value?: Picked[] } } | undefined)?.picks?.value ?? []) as Picked[];
  return picks.flatMap((p) => (p.resolved ?? []).filter((r) => r.kind === "body").map((r) => r.value));
}

function combineOf(f: Feature): PlannedCombine | string {
  const v = (f.definition?.operation?.value ?? {}) as Record<string, unknown>;
  const op = (v.op as { kind?: string } | undefined)?.kind;
  if (op !== "join" && op !== "cut" && op !== "intersect") return "it combines a way BetterCad can't";
  const [target, ...more] = bodiesIn(v.target);
  const tools = bodiesIn(v.tools);
  if (!target || more.length || !tools.length) return "its bodies didn't come across";
  if (v.tools_after !== "consumed" && v.tools_after !== "kept") return "it isn't clear whether it keeps its tools";
  return { kind: "combine", name: f.name ?? "Combine", target, tools, op, keepTools: v.tools_after === "kept" };
}

/** A whole number a parameter holds (a pattern's count). */
function countOf(x: CadDimension | undefined, params: Map<string, CadParameter>): number | null {
  if (!x) return null;
  if (x.kind === "literal") return Math.round(Number(x.value));
  const p = params.get(x.value as string);
  const v = p?.value as { kind?: string; value?: unknown } | undefined;
  const n = Number(v?.value);
  return Number.isFinite(n) ? Math.round(n) : null;
}

/** A world axis and which way along it, from a direction Fusion resolved, or null when it isn't along one. */
function worldAxis(v: P3 | undefined, yUp: boolean): { axis: "x" | "y" | "z"; sign: number } | null {
  if (!v) return null;
  const [x, y, z] = yUp ? [v.x, -v.z, v.y] : [v.x, v.y, v.z];
  const all: ["x" | "y" | "z", number][] = [
    ["x", x],
    ["y", y],
    ["z", z],
  ];
  const big = all.find(([, n]) => Math.abs(Math.abs(n) - 1) < 1e-9);
  if (!big || all.some(([a, n]) => a !== big[0] && Math.abs(n) > 1e-9)) return null;
  return { axis: big[0], sign: Math.sign(big[1]) };
}

interface Run {
  sides?: { kind?: string };
  spacing?: { kind?: string; value?: { count?: CadDimension; pitch?: CadDimension; span?: CadDimension } };
  increments?: unknown[];
}

/** A run of copies: how many and how far apart, or why it can't be rebuilt. */
function runOf(r: Run | undefined, params: Map<string, CadParameter>, c: Converted): { count: number; step: number; both: boolean; expr?: string } | string {
  if (!r) return "it has no run of copies";
  const both = r.sides?.kind === "symmetric";
  if (!both && r.sides?.kind !== "one") return "its copies run a way BetterCad can't rebuild yet";
  if (r.increments?.length) return "its copies are spaced unevenly";
  const count = countOf(r.spacing?.value?.count, params);
  if (count === null || count < 1) return "its count didn't come across";
  if (r.spacing?.kind === "pitch") {
    const d = dimension(r.spacing.value?.pitch, params, c);
    if (!d) return "its spacing didn't come across";
    return { count, step: d.value, both, ...(d.expr && !both ? { expr: d.expr } : {}) };
  }
  if (r.spacing?.kind === "span") {
    const d = dimension(r.spacing.value?.span, params, c);
    if (!d) return "its extent didn't come across";
    // An extent runs from the first copy to the last; both ways, from the middle to each end.
    return { count, step: count > 1 ? d.value / (both ? Math.ceil((count - 1) / 2) : count - 1) : 0, both };
  }
  return "its spacing is set a way BetterCad can't rebuild";
}

function patternOf(f: Feature, c: Converted, params: Map<string, CadParameter>, newBody: () => string): PlannedPattern[] | string {
  const v = (f.definition?.operation?.value ?? {}) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  const changes = (v.instances?.value ?? []) as { change?: { kind?: string }; index?: number[] }[];
  if (changes.some((x) => x.change?.kind !== "skipped")) return "some of its copies are changed, which BetterCad can't rebuild yet";
  const seeds = v.seeds ?? {};
  let of: PlannedPattern["of"];
  let sources: string[];
  if (seeds.kind === "features") {
    of = "features";
    sources = ((seeds.features?.picks?.value ?? []) as { target?: { kind?: string; value?: string } }[]).map((p) =>
      p.target?.kind === "feature_result" ? (p.target.value ?? "") : "",
    );
  } else if (seeds.kind === "bodies") {
    of = "bodies";
    sources = bodiesIn(seeds.bodies);
  } else return "it copies faces, which BetterCad can't rebuild yet";
  if (!sources.length || sources.some((s) => !s)) return "what it copies didn't come across";

  const lay = v.layout ?? {};
  let layout: PlannedPattern["layout"];
  let copies: number;
  let exprs: Record<string, string> | undefined;
  const skip: number[] = [];
  if (lay.kind === "linear") {
    const first = runOf(lay.value?.first?.run, params, c);
    if (typeof first === "string") return first;
    const d1 = worldAxis(lay.value?.first?.direction?.resolved, c.yUp);
    if (!d1) return "it runs along a direction other than X, Y or Z";
    const second = runOf(lay.value?.second?.run, params, c);
    const runs = [{ ...first, ...d1 }];
    if (typeof second !== "string" && second.count > 1 && Math.abs(second.step) > 1e-9) {
      const d2 = worldAxis(lay.value?.second?.direction?.resolved, c.yUp);
      if (!d2) return "its second direction is other than X, Y or Z";
      runs.push({ ...second, ...d2 });
    } else if (typeof second === "string" && lay.value?.second?.direction?.resolved) return second;
    const two = runs[1];
    layout = {
      kind: "rect",
      dir1: d1.axis,
      count1: first.count,
      spacing1: d1.sign * first.step,
      dir2: two?.axis ?? (d1.axis === "x" ? "y" : "x"),
      count2: two?.count ?? 1,
      spacing2: two ? two.sign * two.step : 0,
      ...(first.both ? { both1: true } : {}),
      ...(two?.both ? { both2: true } : {}),
    };
    if (first.expr && d1.sign > 0) exprs = { spacing1: first.expr };
    copies = first.count * (two?.count ?? 1);
    // Fusion numbers a copy by its steps from the original along each run (back is negative); Pattern counts its
    // places along the first run, row by row, without the original.
    for (const x of changes) {
      const [i = 0, j = 0] = x.index ?? [];
      const n = placeNumber(layout, i, j);
      if (!n || (two === undefined && j)) return "a copy it leaves out didn't come across";
      skip.push(n);
    }
  } else if (lay.kind === "circular") {
    const a = lay.value?.angular as Run | undefined;
    const round = a?.sides?.kind === "symmetric";
    if (!round && a?.sides?.kind !== "one") return "its copies go round a way BetterCad can't rebuild yet";
    const count = countOf(a.spacing?.value?.count, params);
    const span = dimension(a.spacing?.value?.span, params, c);
    if (a.spacing?.kind !== "span" || count === null || !span) return "its count or angle didn't come across";
    const ax = lay.value?.axis?.resolved as { origin?: P3; direction?: P3 } | undefined;
    if (!ax?.origin || !ax.direction) return "its axis didn't come across";
    const up = (p: P3): [number, number, number] => (c.yUp ? [p.x, -p.z, p.y] : [p.x, p.y, p.z]);
    const angle = Math.abs(span.value) * DEG;
    layout = { kind: "circle", count, angle: Math.min(360, angle), ...(round ? { both: true } : {}), axis: { origin: up(ax.origin), dir: up(ax.direction) } };
    // Both ways round, Fusion puts the odd copy back where Pattern puts it on: turn the other way, and count back.
    const flip = span.value < 0 !== round;
    if (flip) layout.axis.dir = layout.axis.dir.map((n) => -n) as [number, number, number];
    copies = count;
    for (const x of changes) {
      const n = x.index?.length === 1 ? placeNumber(layout, round ? -x.index[0]! : x.index[0]!) : undefined;
      if (!n) return "a copy it leaves out didn't come across";
      skip.push(n);
    }
  } else return "it is a kind of pattern BetterCad can't rebuild yet";

  const left = [...new Set(skip.filter((n) => n > 0))].sort((a, b) => a - b);
  if (left.length >= copies - 1) return "it leaves every copy out";
  const made = of === "bodies" ? sources.flatMap(() => Array.from({ length: copies - 1 - left.length }, newBody)) : [];
  return [{ kind: "pattern", name: f.name ?? "Pattern", of, sources, layout, made, ...(left.length ? { skip: left } : {}), ...(exprs ? { exprs } : {}) }];
}
