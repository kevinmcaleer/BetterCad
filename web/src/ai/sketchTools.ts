/**
 * ASK AI: SKETCHES, EXTRUDES AND REVOLVES
 * =============================================================================
 *
 * Kev (2026-12-19): a model the AI builds from boxes and cylinders is a pile of operations on solids, which is hard to
 * read and hard to change. Built the Fusion way instead, from a dimensioned sketch and an extrude, the person opens the
 * sketch and sees every size, named d1, d2… and tied to the parameters, and changes the part by changing a number.
 *
 * So `add_sketch` draws whole shapes (rectangles, circles, slots, polygons and outlines of lines and arcs) the way the
 * sketch tools do: shared corners, level and upright lines, a size on every edge and each shape placed from the origin.
 * The solver then takes out any size that repeats another, so the sketch solves cleanly, and says how much is left
 * free. `extrude` and `revolve` turn its closed regions into bodies with the same steps the Extrude and Revolve tools
 * make. Pure, like tools.ts: the panel passes the solver in.
 */
import {
  Draft,
  arcFrom3,
  dist,
  polygonPoints,
  profiles,
  regions,
  type Id,
  type Profile,
  type Sketch,
  type SolveResult,
  type Vec2,
  type WorldPlane,
} from "@bettercad/sketch";
import {
  addExtrude,
  addRevolve,
  addSketch,
  build,
  newId,
  profileAt,
  seedOf,
  setExpr,
  updateSketch,
  type ExtrudeOperation,
  type Feature,
  type ModelDoc,
  type Part,
  type SketchFeature,
} from "@bettercad/kernel/document";
import { evaluate } from "@bettercad/ui";
import type { AiTool } from "./tools";

/** What the panel hands in: the planegcs solver, once loaded. */
export interface SketchSolver {
  solve(sketch: Sketch): SolveResult;
}

/** What a call did, before tools.ts adds the steps made and any failure. */
export interface SketchOutcome {
  doc: ModelDoc;
  said: string;
  forAi?: string;
  made?: string[];
}

const num = { anyOf: [{ type: "number" }, { type: "string" }] };
const xy = (what: string) => ({
  type: "object",
  description: `${what}, mm in the sketch: x and y, each a number or an expression using parameters.`,
  properties: { x: num, y: num },
  required: ["x", "y"],
  additionalProperties: false,
});
const profilePicks = {
  type: "array",
  items: { type: "integer" },
  description: "Region numbers from add_sketch's answer. Leave out to use every filled region: shapes with the shapes inside them left as holes.",
};
const operation = {
  type: "string",
  enum: ["new", "join", "cut", "intersect"],
  description: "new makes a new body (the default); join adds to the target; cut removes from the targets; intersect keeps the overlap.",
};
const target = { type: "array", items: { type: "string" }, description: "For join, cut and intersect: body ids or names. Join takes the first." };

export const SKETCH_TOOLS: AiTool[] = [
  {
    name: "add_sketch",
    description:
      "Draw a sketch: whole shapes on a plane, sized and placed with dimensions the person can see and change. Prefer this, then extrude or revolve, over add_shape for the main shape of a part. " +
      'Planes: "XY" is the floor (sketch x = world X, y = world Y); "XZ" is the front (x = world X, y = world Z, up); "YZ" is the side (x = world Y, y = world Z, up). offset moves the plane along its normal: up for XY, towards -Y for XZ, towards +X for YZ, so to sketch on top of a 5 mm plate use XY with offset 5. ' +
      "Every number may be an expression using parameters. Shapes: rectangle (centre or corner = its lower left, width along x, height along y); circle (centre, diameter); slot (centre, length centre to centre, width, angle degrees); polygon (centre, sides, diameter across the corners); outline (points in order, closed unless closed: false; a point with through makes the edge arriving at it an arc through that point). " +
      "Shapes inside shapes become holes when extruded, so a plate with circles in it extrudes as a plate with holes. The answer lists the closed regions by number.",
    input_schema: {
      type: "object",
      properties: {
        name: { type: "string", description: 'What it draws, such as "Base outline".' },
        plane: { type: "string", enum: ["XY", "XZ", "YZ"] },
        offset: num,
        shapes: {
          type: "array",
          items: {
            type: "object",
            properties: {
              type: { type: "string", enum: ["rectangle", "circle", "slot", "polygon", "outline"] },
              centre: xy("Centre"),
              corner: xy("Lower left corner"),
              width: num,
              height: num,
              diameter: num,
              length: num,
              angle: num,
              sides: { type: "integer" },
              points: {
                type: "array",
                items: {
                  type: "object",
                  properties: { x: num, y: num, through: xy("A point on the arc that ends here") },
                  required: ["x", "y"],
                  additionalProperties: false,
                },
              },
              closed: { type: "boolean" },
              construction: { type: "boolean", description: "A guide line, never part of a region." },
            },
            required: ["type"],
            additionalProperties: false,
          },
        },
      },
      required: ["plane", "shapes"],
      additionalProperties: false,
    },
  },
  {
    name: "extrude",
    description:
      "Push a sketch's regions along its plane's normal into a solid: a new body, or joined to, cut from or intersected with bodies. A negative distance goes the other way; symmetric goes half each way. Use through_all with cut for holes that go right through.",
    input_schema: {
      type: "object",
      properties: {
        sketch: { type: "string", description: "The sketch's id or name." },
        profiles: profilePicks,
        distance: num,
        direction: { type: "string", enum: ["one", "symmetric"] },
        operation,
        targets: target,
        through_all: { type: "boolean" },
        name: { type: "string", description: "The new body's name, for operation new." },
      },
      required: ["sketch"],
      additionalProperties: false,
    },
  },
  {
    name: "revolve",
    description:
      "Turn a sketch's regions round the sketch's own x or y axis (through its origin) into a solid, for round parts: wheels, knobs, bushes. Draw the half profile on one side of the axis.",
    input_schema: {
      type: "object",
      properties: {
        sketch: { type: "string", description: "The sketch's id or name." },
        profiles: profilePicks,
        axis: { type: "string", enum: ["x", "y"] },
        angle: { type: "number", description: "Degrees, 1 to 360. 360 when left out." },
        operation,
        targets: target,
        name: { type: "string", description: "The new body's name, for operation new." },
      },
      required: ["sketch", "axis"],
      additionalProperties: false,
    },
  },
];

const NAMES = new Set(SKETCH_TOOLS.map((t) => t.name));
export const isSketchTool = (name: string) => NAMES.has(name);

// ── Reading numbers ─────────────────────────────────────────────────────────

type Scope = Record<string, number>;
/** A number, and the expression to keep when it was one. */
interface Num {
  value: number;
  expr?: string;
}

function readNum(v: unknown, scope: Scope, what: string, fallback?: number): Num {
  if (v === undefined || v === null || v === "") {
    if (fallback === undefined) throw new Error(`Give ${what}`);
    return { value: fallback };
  }
  if (typeof v === "number") {
    if (!Number.isFinite(v)) throw new Error(`${what} isn't a number`);
    return { value: v };
  }
  const text = String(v).trim();
  if (/^-?\d+(\.\d+)?$/.test(text)) return { value: Number(text) };
  try {
    return { value: evaluate(text, scope), expr: text };
  } catch (e) {
    throw new Error(`${what}: ${e instanceof Error ? e.message : `can't read ${text}`}`);
  }
}

function readXY(v: unknown, scope: Scope, what: string): { x: Num; y: Num } {
  if (!v || typeof v !== "object") throw new Error(`Give ${what} as { x, y }`);
  const o = v as { x?: unknown; y?: unknown };
  return { x: readNum(o.x, scope, `${what}.x`), y: readNum(o.y, scope, `${what}.y`) };
}

const positive = (n: Num, what: string) => {
  if (!(n.value > 0)) throw new Error(`${what} must be more than 0 mm`);
  return n;
};

const round = (n: number) => Math.round(n * 100) / 100;
const label = (n: Num) => `${round(n.value)}`;
/** The expression a dimension keeps: the parameter expression if there was one, else the number. */
const dimText = (n: Num) => ({ expression: n.expr ?? label({ value: Math.abs(n.value) }) });

// ── Drawing ─────────────────────────────────────────────────────────────────

/** A draft that knows the sketch's origin and places points from it with sizes. */
class Drawing {
  readonly d: Draft;
  private origin: Id | null = null;
  /** The sizes this call added: the only ones the solver may take back. */
  readonly sizes = new Set<Id>();
  /** Constraints this call added. */
  readonly ties = new Set<Id>();
  constructor(base: Sketch) {
    this.d = new Draft(base);
  }
  /** The fixed point at the sketch's origin, made the first time it is needed. */
  originPoint(): Id {
    if (this.origin) return this.origin;
    const fixed = new Set(this.d.constraints.flatMap((c) => (c.type === "fix" ? [c.p] : [])));
    const had = this.d.entities.find((e) => e.kind === "point" && fixed.has(e.id) && Math.hypot(e.x, e.y) < 1e-9);
    if (had) return (this.origin = had.id);
    this.origin = this.d.point([0, 0]);
    this.d.constrain({ type: "fix", p: this.origin });
    return this.origin;
  }
  size(kind: Parameters<Draft["dimension"]>[0], refs: Id[], n: Num) {
    const id = this.d.dimension(kind, refs, Math.abs(n.value), dimText(n));
    this.sizes.add(id);
    return id;
  }
  tie(c: Parameters<Draft["constrain"]>[0]) {
    const id = this.d.constrain(c);
    this.ties.add(id);
    return id;
  }
  /**
   * A point placed from the origin: the origin itself at (0, 0), lined up with it on an axis it shares, otherwise a
   * size across and a size up.
   */
  placed(at: { x: Num; y: Num }, construction = false): Id {
    const [x, y] = [at.x.value, at.y.value];
    const zero = (n: Num) => Math.abs(n.value) < 1e-9 && !n.expr;
    if (zero(at.x) && zero(at.y)) return this.originPoint();
    const o = this.originPoint();
    const p = this.d.point([x, y], construction);
    if (zero(at.x)) this.tie({ type: "vertical", e: o, b: p });
    else this.size("distanceX", [o, p], at.x);
    if (zero(at.y)) this.tie({ type: "horizontal", e: o, b: p });
    else this.size("distanceY", [o, p], at.y);
    return p;
  }
}

/** Draws one shape; returns what it was, for the answer. */
function drawShape(g: Drawing, raw: unknown, scope: Scope, n: number): string {
  if (!raw || typeof raw !== "object") throw new Error(`Shape ${n} isn't an object`);
  const s = raw as Record<string, unknown>;
  const d = g.d;
  const guide = s.construction === true;
  const line = (a: Id, b: Id, auto = true) => {
    const id = d.line(a, b, { auto });
    if (guide) d.entities = d.entities.map((e) => (e.id === id ? { ...e, construction: true } : e));
    return id;
  };
  const mark = (id: Id) => {
    if (guide) d.entities = d.entities.map((e) => (e.id === id ? { ...e, construction: true } : e));
    return id;
  };
  switch (s.type) {
    case "rectangle": {
      const w = positive(readNum(s.width, scope, `shape ${n} width`), "width");
      const h = positive(readNum(s.height, scope, `shape ${n} height`), "height");
      const centred = s.centre !== undefined || s.corner === undefined;
      const at =
        s.centre !== undefined ? readXY(s.centre, scope, `shape ${n} centre`) : s.corner !== undefined ? readXY(s.corner, scope, `shape ${n} corner`) : null;
      const base = at ?? { x: { value: 0 }, y: { value: 0 } };
      const [x0, y0] = centred ? [base.x.value - w.value / 2, base.y.value - h.value / 2] : [base.x.value, base.y.value];
      const c = centred
        ? [d.point([x0, y0]), d.point([x0 + w.value, y0]), d.point([x0 + w.value, y0 + h.value]), d.point([x0, y0 + h.value])]
        : [g.placed(base), d.point([x0 + w.value, y0]), d.point([x0 + w.value, y0 + h.value]), d.point([x0, y0 + h.value])];
      const bottom = line(c[0]!, c[1]!, false);
      const right = line(c[1]!, c[2]!, false);
      const top = line(c[2]!, c[3]!, false);
      const left = line(c[3]!, c[0]!, false);
      g.tie({ type: "horizontal", e: bottom });
      g.tie({ type: "horizontal", e: top });
      g.tie({ type: "vertical", e: right });
      g.tie({ type: "vertical", e: left });
      g.size("length", [bottom], w);
      g.size("length", [right], h);
      if (centred) {
        // Centred: a construction diagonal with the centre point on its middle, as the centre rectangle tool draws it.
        const diag = d.line(c[0]!, c[2]!, { construction: true, auto: false });
        g.tie({ type: "midpoint", p: g.placed(base, true), line: diag });
      }
      return `${label(w)} × ${label(h)} mm rectangle`;
    }
    case "circle": {
      const dia = positive(readNum(s.diameter, scope, `shape ${n} diameter`), "diameter");
      const at = s.centre !== undefined ? readXY(s.centre, scope, `shape ${n} centre`) : { x: { value: 0 }, y: { value: 0 } };
      const id = mark(d.circle(g.placed(at), dia.value / 2));
      g.size("diameter", [id], dia);
      return `${label(dia)} mm circle`;
    }
    case "slot": {
      const len = positive(readNum(s.length, scope, `shape ${n} length`), "length");
      const wid = positive(readNum(s.width, scope, `shape ${n} width`), "width");
      const turn = (readNum(s.angle, scope, `shape ${n} angle`, 0).value * Math.PI) / 180;
      const at = s.centre !== undefined ? readXY(s.centre, scope, `shape ${n} centre`) : { x: { value: 0 }, y: { value: 0 } };
      const u: Vec2 = [Math.cos(turn), Math.sin(turn)];
      const [cx, cy] = [at.x.value, at.y.value];
      const pa: Vec2 = [cx - (u[0] * len.value) / 2, cy - (u[1] * len.value) / 2];
      const pb: Vec2 = [cx + (u[0] * len.value) / 2, cy + (u[1] * len.value) / 2];
      const r = wid.value / 2;
      const nv: Vec2 = [-u[1] * r, u[0] * r];
      const off = (p: Vec2, k: number): Vec2 => [p[0] + nv[0] * k, p[1] + nv[1] * k];
      const ca = d.point(pa, true);
      const cb = d.point(pb, true);
      const [a1, b1, b2, a2] = [d.point(off(pa, 1)), d.point(off(pb, 1)), d.point(off(pb, -1)), d.point(off(pa, -1))];
      const centre = d.line(ca, cb, { construction: true });
      const side1 = line(a1, b1, false);
      const endB = mark(d.arc(cb, b2, b1));
      const side2 = line(b2, a2, false);
      const endA = mark(d.arc(ca, a1, a2));
      for (const [l, c] of [
        [side1, endA],
        [side1, endB],
        [side2, endA],
        [side2, endB],
      ] as const)
        g.tie({ type: "tangent", a: l, b: c });
      g.tie({ type: "equal", a: endA, b: endB });
      g.size("length", [centre], len);
      g.size("diameter", [endA], wid);
      g.tie({ type: "midpoint", p: g.placed(at, true), line: centre });
      return `${label(len)} mm slot, ${label(wid)} mm wide`;
    }
    case "polygon": {
      const dia = positive(readNum(s.diameter, scope, `shape ${n} diameter`), "diameter");
      const sides = Math.max(3, Math.min(12, Math.round(Number(s.sides) || 6)));
      const at = s.centre !== undefined ? readXY(s.centre, scope, `shape ${n} centre`) : { x: { value: 0 }, y: { value: 0 } };
      const c: Vec2 = [at.x.value, at.y.value];
      const centre = g.placed(at, true);
      const ring = d.circle(centre, dia.value / 2, true);
      const pts = polygonPoints(c, dia.value / 2, sides).map((p) => d.point(p));
      const lines = pts.map((p, i) => line(p, pts[(i + 1) % sides]!));
      for (const p of pts) g.tie({ type: "pointOn", p, e: ring });
      for (let i = 1; i < sides; i++) g.tie({ type: "equal", a: lines[0]!, b: lines[i]! });
      g.size("diameter", [ring], dia);
      return `${sides}-sided polygon, ${label(dia)} mm across the corners`;
    }
    case "outline": {
      const raw = Array.isArray(s.points) ? (s.points as unknown[]) : [];
      if (raw.length < 2) throw new Error(`Shape ${n}: an outline needs at least 2 points`);
      const closed = s.closed !== false && raw.length > 2;
      const pts = raw.map((p, i) => ({ at: readXY(p, scope, `shape ${n} point ${i + 1}`), through: (p as { through?: unknown }).through }));
      const ids = pts.map((p, i) => (i === 0 ? g.placed(p.at) : d.point([p.at.x.value, p.at.y.value])));
      const edges = closed ? pts.length : pts.length - 1;
      let arcs = 0;
      for (let i = 0; i < edges; i++) {
        const j = (i + 1) % pts.length;
        const [a, b] = [ids[i]!, ids[j]!];
        const through = pts[j]!.through;
        if (through !== undefined) {
          const t = readXY(through, scope, `shape ${n} point ${j + 1} through`);
          const fit = arcFrom3(d.xy(a), [t.x.value, t.y.value], d.xy(b));
          if (!fit) throw new Error(`Shape ${n}: the arc to point ${j + 1} is a straight line. Leave out through.`);
          const arc = mark(fit.ccw ? d.arc(fit.c, a, b) : d.arc(fit.c, b, a));
          g.size("radius", [arc], { value: fit.r });
          arcs++;
        } else {
          const l = line(a, b);
          g.size("length", [l], { value: dist(d.xy(a), d.xy(b)) });
        }
      }
      return `${closed ? "closed" : "open"} outline of ${edges - arcs} line${edges - arcs === 1 ? "" : "s"}${arcs ? ` and ${arcs} arc${arcs === 1 ? "" : "s"}` : ""}`;
    }
  }
  throw new Error(`Shape ${n}: pick a type: rectangle, circle, slot, polygon or outline`);
}

/**
 * Solves the drawn sketch, taking out one size or tie this call added at a time while the solver says it repeats or
 * fights another, so the sketch is left solving cleanly. Returns the sketch and how much it has left free.
 */
function settle(sketch: Sketch, mine: { sizes: Set<Id>; ties: Set<Id> }, solver?: SketchSolver): { sketch: Sketch; free?: number; dropped: number } {
  if (!solver) return { sketch, dropped: 0 };
  let s = sketch;
  let dropped = 0;
  for (let i = 0; i < 40; i++) {
    const r = solver.solve(s);
    if (r.status === "ok") return { sketch: r.sketch, free: r.dof, dropped };
    const blamed = [...r.redundant, ...r.conflicting];
    // Sizes the outlines added go first (each edge got one), then ties; never anything the sketch had before.
    const pick = [...blamed].reverse().find((id) => mine.sizes.has(id)) ?? [...blamed].reverse().find((id) => mine.ties.has(id));
    if (!pick) {
      if (r.status === "redundant") return { sketch: r.sketch, free: r.dof, dropped };
      throw new Error("The sketch's shapes fight each other, so it can't be solved. Check the sizes and try again.");
    }
    s = { ...s, dimensions: s.dimensions.filter((d) => d.id !== pick), constraints: s.constraints.filter((c) => c.id !== pick) };
    mine.sizes.delete(pick);
    mine.ties.delete(pick);
    dropped++;
  }
  return { sketch: s, dropped };
}

/** The closed regions of a sketch as Extrude picks them, numbered from 1, and which are filled by default. */
export function sketchRegions(sketch: Sketch): { list: Profile[]; filled: number[] } {
  const list = regions(sketch, { split: true });
  const solid = profiles(sketch).profiles;
  const filled = list.flatMap((r, i) => (profileAt(solid, seedOf(r)) ? [i + 1] : []));
  return { list, filled };
}

function describeRegions(sketch: Sketch): string {
  const { list, filled } = sketchRegions(sketch);
  if (!list.length) return " It has no closed regions yet, so nothing to extrude.";
  const lines = list.map((r, i) => {
    const xs = r.points.map((p) => p[0]);
    const ys = r.points.map((p) => p[1]);
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    const holes = r.holes.length ? `, ${r.holes.length} hole${r.holes.length === 1 ? "" : "s"}` : "";
    return `${i + 1}: ${round(x1 - x0)} × ${round(y1 - y0)} mm centred at (${round((x0 + x1) / 2)}, ${round((y0 + y1) / 2)})${holes}${filled.includes(i + 1) ? "" : ", not filled"}`;
  });
  return ` Regions: ${lines.join("; ")}. Extrude fills ${filled.join(", ") || "none"} unless you pick.`;
}

// ── Running ─────────────────────────────────────────────────────────────────

const sketchSteps = (doc: ModelDoc) => doc.features.filter((f): f is SketchFeature => f.type === "sketch");

function findSketch(doc: ModelDoc, ref: unknown): SketchFeature {
  const key = String(ref ?? "").trim();
  const all = sketchSteps(doc);
  const f = all.find((x) => x.id === key) ?? all.find((x) => x.name.toLowerCase() === key.toLowerCase());
  if (!f) throw new Error(`There is no sketch called ${key}. Call get_model for the sketches.`);
  return f;
}

function findBodies(doc: ModelDoc, refs: unknown): Part[] {
  const parts = build(doc).parts;
  if (!Array.isArray(refs) || !refs.length) return [];
  return refs.map((r) => {
    const key = String(r);
    const p = parts.find((x) => x.id === key) ?? parts.find((x) => x.name.toLowerCase() === key.toLowerCase());
    if (!p) throw new Error(`There is no body called ${key}. Call get_model for the ids.`);
    return p;
  });
}

/** The seeds for the picked regions, or every filled one. */
function seedsFor(sketch: Sketch, picks: unknown): Vec2[] {
  const { list, filled } = sketchRegions(sketch);
  if (!list.length) throw new Error("That sketch has no closed regions. Close its shapes first.");
  const nums = Array.isArray(picks) && picks.length ? picks.map(Number) : filled;
  if (!nums.length) throw new Error("Pick the regions to use by number");
  return nums.map((k) => {
    const r = list[k - 1];
    if (!Number.isInteger(k) || !r) throw new Error(`There is no region ${k}: the sketch has ${list.length}`);
    return seedOf(r);
  });
}

function readOp(a: Record<string, unknown>, doc: ModelDoc): { op: ExtrudeOperation; targets: string[] } {
  const op: ExtrudeOperation = a.operation === "join" || a.operation === "cut" || a.operation === "intersect" ? a.operation : "new";
  const targets = findBodies(doc, a.targets).map((p) => p.id);
  if (op !== "new" && !targets.length) throw new Error(`Name the body to ${op === "join" ? "join to" : op} in targets`);
  return { op, targets };
}

/** Gives a new body the name asked for. */
function nameBody(doc: ModelDoc, stepId: string, name: unknown): ModelDoc {
  const to = typeof name === "string" ? name.trim() : "";
  if (!to) return doc;
  return {
    ...doc,
    features: doc.features.map((f) =>
      f.id === stepId && (f.type === "extrude" || f.type === "revolve") ? ({ ...f, body: { ...f.body, name: to } } as Feature) : f,
    ),
  };
}

export function runSketchTool(doc: ModelDoc, name: string, a: Record<string, unknown>, scope: Scope, solver?: SketchSolver): SketchOutcome {
  switch (name) {
    case "add_sketch": {
      const plane = (a.plane === "XZ" || a.plane === "YZ" ? a.plane : "XY") as WorldPlane;
      const offset = readNum(a.offset, scope, "offset", 0);
      const shapes = Array.isArray(a.shapes) ? a.shapes : [];
      if (!shapes.length) throw new Error("Give the sketch at least one shape");
      let next = addSketch(doc, { kind: "world", plane, offset: offset.value });
      const step = next.features[next.features.length - 1] as SketchFeature;
      const g = new Drawing(step.sketch);
      const drew = shapes.map((s, i) => drawShape(g, s, scope, i + 1));
      const { sketch, free, dropped } = settle(g.d.done().sketch, g, solver);
      next = updateSketch(next, step.id, () => sketch);
      const title = typeof a.name === "string" && a.name.trim() ? a.name.trim() : step.name;
      if (title !== step.name)
        next = {
          ...next,
          features: next.features.map((f) => (f.id === step.id && f.type === "sketch" ? { ...f, name: title, sketch: { ...f.sketch, name: title } } : f)),
        };
      const done = (next.features.find((f) => f.id === step.id) as SketchFeature).sketch;
      const sizes = done.dimensions.filter((d) => d.driving && d.name).map((d) => `${d.name} = ${d.expression}`);
      const state = free === undefined ? "" : free === 0 ? " Fully constrained." : ` ${free} degree${free === 1 ? "" : "s"} of freedom left.`;
      return {
        doc: next,
        said: `Drew ${title} on the ${plane} plane${offset.value ? ` ${round(offset.value)} mm along` : ""}: ${drew.join(", ")}.`,
        forAi: ` Its id is ${step.id}.${state}${dropped ? ` ${dropped} size${dropped === 1 ? " repeated" : "s repeated"} others and ${dropped === 1 ? "was" : "were"} left off.` : ""} Sizes: ${sizes.join(", ") || "none"}.${describeRegions(done)}`,
      };
    }

    case "extrude": {
      const step = findSketch(doc, a.sketch);
      const seeds = seedsFor(step.sketch, a.profiles);
      const { op, targets } = readOp(a, doc);
      const all = a.through_all === true;
      if (all && op !== "cut" && op !== "intersect") throw new Error("through_all works with cut and intersect. Give a distance instead.");
      const distance = all ? readNum(a.distance, scope, "distance", 10) : readNum(a.distance, scope, "distance");
      if (!(Math.abs(distance.value) > 1e-9)) throw new Error("Give a distance other than 0 mm");
      const direction = a.direction === "symmetric" ? "symmetric" : "one";
      const id = newId("f");
      const bodyId = newId();
      let next = addExtrude(
        doc,
        {
          sketch: step.id,
          seeds,
          split: true,
          distance: distance.value,
          direction,
          operation: op,
          ...(all ? { extent: "all" as const } : {}),
          ...(targets.length ? { target: targets[0], targets } : {}),
        },
        id,
        bodyId,
      );
      if (distance.expr) next = setExpr(next, id, "distance", distance.expr);
      next = nameBody(next, id, a.name);
      const f = next.features.find((x) => x.id === id);
      const body = f?.type === "extrude" ? f.body.name : "";
      const how = all ? "through all" : `${label({ value: Math.abs(distance.value) })} mm${direction === "symmetric" ? " both ways" : ""}`;
      const what =
        op === "new" ? `into ${body}` : op === "join" ? "joined to the target" : op === "cut" ? "cut from the targets" : "intersected with the targets";
      return {
        doc: next,
        said: `Extruded ${step.name} ${how}, ${what}.`,
        forAi: op === "new" ? ` The new body's id is ${bodyId}.` : "",
        made: op === "new" ? [bodyId] : undefined,
      };
    }

    case "revolve": {
      const step = findSketch(doc, a.sketch);
      const seeds = seedsFor(step.sketch, a.profiles);
      const { op, targets } = readOp(a, doc);
      const angle = typeof a.angle === "number" && a.angle >= 1 && a.angle <= 360 ? a.angle : 360;
      const axis = a.axis === "y" ? "y" : "x";
      const id = newId("f");
      const bodyId = newId();
      let next = addRevolve(
        doc,
        { sketch: step.id, seeds, split: true, axis: { kind: axis }, angle, operation: op, ...(targets.length ? { target: targets[0], targets } : {}) },
        id,
        bodyId,
      );
      next = nameBody(next, id, a.name);
      const f = next.features.find((x) => x.id === id);
      const body = f?.type === "revolve" ? f.body.name : "";
      return {
        doc: next,
        said: `Revolved ${step.name} ${angle}° round its ${axis} axis${op === "new" ? ` into ${body}` : `, ${op === "join" ? "joined to" : op === "cut" ? "cut from" : "intersected with"} the target`}.`,
        forAi: op === "new" ? ` The new body's id is ${bodyId}.` : "",
        made: op === "new" ? [bodyId] : undefined,
      };
    }
  }
  throw new Error(`There is no tool called ${name}`);
}

/** One line per sketch for describeModel: its id, plane and regions. */
export function describeSketches(doc: ModelDoc): string | null {
  const all = sketchSteps(doc);
  if (!all.length) return null;
  const lines = all.slice(-20).map((f) => {
    const p = f.sketch.plane;
    const on = p.kind === "world" ? `${p.plane}${p.offset ? ` offset ${round(p.offset)} mm` : ""}` : p.kind === "face" ? "a face" : "a construction plane";
    const n = sketchRegions(f.sketch).list.length;
    return `- ${f.name} (id ${f.id}): on ${on}, ${n} region${n === 1 ? "" : "s"}, ${f.sketch.dimensions.length} size${f.sketch.dimensions.length === 1 ? "" : "s"}`;
  });
  return `Sketches (${all.length}${all.length > 20 ? ", last 20" : ""}):\n${lines.join("\n")}`;
}
