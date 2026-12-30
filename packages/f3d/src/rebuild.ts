import {
  addCoil,
  addCombine,
  addDesign,
  addExtrude,
  addFinish,
  addPart,
  addPattern,
  addRevolve,
  copyId,
  makeComponent,
  newDoc,
  newId,
  type ModelDoc,
} from "@bettercad/kernel/document";
import type { BodyMesh } from "@bettercad/kernel";
import type { Converted } from "./convert";
import type { FaceWitness, Plan, Witness } from "./timeline";

/** A built body, as much of it as finding edges needs. */
export interface EdgeBody {
  id: string;
  mesh: BodyMesh;
  names?: { edges: string[]; faces?: string[] };
}

/** Builds a document so far, for a fillet or chamfer to find its edges on. */
export type BuildSoFar = (doc: ModelDoc) => Promise<EdgeBody[]>;

/**
 * A Fusion design as BetterCad steps (#1051, release 2): its parameters and sketches, then each of Fusion's steps
 * rebuilt from those sketches, named as Fusion named them, so the bodies follow a change to a sketch or a parameter.
 * `ids` gives each sketch step's id. Body ids come back by Fusion's body id, so the importer can select them. A fillet
 * or chamfer builds the steps before it (`build`) to find its edges where Fusion's were.
 */
export async function rebuiltDesign(
  doc: ModelDoc,
  c: Converted,
  plan: Plan,
  ids: { sketches: string[] },
  build: BuildSoFar,
  at?: number,
): Promise<{ doc: ModelDoc; bodies: Map<string, string> }> {
  let out = addDesign(doc, { params: c.params, sketches: c.sketches }, { import: "", sketches: ids.sketches }, at);
  let i = at === undefined ? out.features.length : at + c.sketches.length;
  const names = new Map(plan.bodies.map((b) => [b.id, b.name]));
  const bodies = new Map<string, string>();
  /** BetterCad's step ids for each Fusion step, for a pattern of features to name. */
  const stepsOf = new Map<string, string[]>();
  const note = (from: string | undefined, id: string) => from && stepsOf.set(from, [...(stepsOf.get(from) ?? []), id]);
  let n = 0;
  for (const s of plan.steps) {
    if (s.kind === "pattern") {
      const id = newId("f");
      const features = s.of === "features" ? s.sources.flatMap((x) => stepsOf.get(x) ?? []) : undefined;
      const parts = s.of === "bodies" ? s.sources.map((x) => bodies.get(x)) : [];
      if (features && features.length === 0) throw new Error(`${s.name} copies a step that isn't there`);
      if (parts.some((x) => !x)) throw new Error(`${s.name} copies a body that isn't there`);
      const L = s.layout;
      let shape: Parameters<typeof addPattern>[1];
      if (L.kind === "rect")
        shape = {
          kind: "rect",
          parts: parts as string[],
          dir1: L.dir1,
          count1: L.count1,
          spacing1: L.spacing1,
          dir2: L.dir2,
          count2: L.count2,
          spacing2: L.spacing2,
          ...(L.both1 ? { both1: true } : {}),
          ...(L.both2 ? { both2: true } : {}),
        };
      else {
        // Round a world axis through the origin when it is one; otherwise round Fusion's axis, held by a body.
        const world = (["x", "y", "z"] as const).find((_, k) => Math.abs(Math.abs(L.axis.dir[k]!) - 1) < 1e-9 && L.axis.dir[k]! > 0);
        const atOrigin = L.axis.origin.every((v, k) => Math.abs(v) < 1e-9 || (world && ["x", "y", "z"][k] === world));
        const holder = parts[0] ?? [...bodies.values()][0];
        shape = { kind: "circle", parts: parts as string[], count: L.count, angle: L.angle, axis: world ?? "z", ...(L.both ? { both: true } : {}) };
        if (!(world && atOrigin)) {
          if (!holder) throw new Error(`${s.name} has no body to hold its axis`);
          shape.axisRef = { body: holder, kind: "edge", index: -1, geo: { t: "line", origin: L.axis.origin, dir: L.axis.dir } };
        }
      }
      if (s.skip?.length) shape.skip = s.skip;
      out = addPattern(out, { ...shape, ...(features ? { of: "features" as const, features } : {}) }, id, i++);
      out = { ...out, features: out.features.map((f) => (f.id === id ? { ...f, name: s.name, ...(s.exprs ? { exprs: s.exprs } : {}) } : f)) };
      note(s.from, id);
      if (s.of === "bodies") {
        const per = s.made.length / s.sources.length;
        // Fusion makes no body for a copy left out, so its bodies are the kept copies in order.
        const left = new Set(s.skip ?? []);
        const all = L.kind === "rect" ? L.count1 * L.count2 : L.count;
        const kept = Array.from({ length: all - 1 }, (_, k) => k).filter((k) => !left.has(k + 1));
        s.sources.forEach((src, j) => s.made.slice(j * per, (j + 1) * per).forEach((m, k) => bodies.set(m, copyId({ id }, bodies.get(src)!, kept[k]!))));
      }
      continue;
    }
    if (s.kind === "combine") {
      const target = bodies.get(s.target);
      const tools = s.tools.map((t) => bodies.get(t));
      if (!target || tools.some((t) => !t)) throw new Error(`${s.name} combines a body that isn't there`);
      const id = newId("f");
      out = addCombine(out, { mode: "combine", target, tools: tools.map((t) => ({ id: t!, op: s.op })), ...(s.keepTools ? { keepTools: true } : {}) }, id, i++);
      out = { ...out, features: out.features.map((f) => (f.id === id ? { ...f, name: s.name } : f)) };
      note(s.from, id);
      continue;
    }
    if (s.kind === "revolve") {
      const targets = s.targets.map((x) => bodies.get(x));
      if (targets.some((x) => !x)) throw new Error(`${s.name} changes a body that isn't there`);
      const id = newId("f");
      const body = newId();
      out = addRevolve(
        out,
        {
          sketch: ids.sketches[s.sketch]!,
          seeds: s.seeds,
          split: true,
          axis: "line" in s.axis ? { kind: "line", id: s.axis.line } : { kind: "ref", ref: { origin: s.axis.origin } },
          angle: s.angle,
          ...(s.symmetric ? { symmetric: true } : {}),
          ...(s.surface ? { surface: true as const } : {}),
          ...(s.lines ? { lines: s.lines } : {}),
          operation: s.operation,
          ...(targets.length ? { target: targets[0], targets: targets as string[] } : {}),
        },
        id,
        body,
        i++,
      );
      out = { ...out, features: out.features.map((f) => (f.id === id ? { ...f, name: s.name, ...(s.exprs ? { exprs: s.exprs } : {}) } : f)) };
      if (s.body) bodies.set(s.body, body);
      note(s.from, id);
      continue;
    }
    if (s.kind === "primitive") {
      const only = new Set(bodies.values());
      const target = s.targets[0] ? bodies.get(s.targets[0]) : only.size === 1 ? [...only][0] : undefined;
      if (s.operation !== "new" && !target) throw new Error(`${s.name}: which body it changes didn't come across`);
      const id = newId("f");
      const partId = newId();
      out = addPart(out, s.shape, partId, i++);
      const [x, y, z] = s.position;
      const [sx, sy, sz] = s.size;
      out = {
        ...out,
        features: out.features.map((f) =>
          f.type === "add" && f.part.id === partId
            ? { ...f, id, name: s.name, part: { ...f.part, name: s.name, position: { x, y, z }, size: { x: sx, y: sy, z: sz } } }
            : f,
        ),
      };
      note(s.from, id);
      if (s.operation === "new") bodies.set(s.body!, partId);
      else out = addCombine(out, { mode: "combine", target: target!, tools: [{ id: partId, op: s.operation }] }, newId("f"), i++);
      continue;
    }
    if (s.kind === "coil") {
      const targets = s.targets.map((x) => bodies.get(x));
      if (targets.some((x) => !x)) throw new Error(`${s.name} changes a body that isn't there`);
      const id = newId("f");
      const bodyId = newId();
      out = addCoil(
        out,
        {
          frame: s.frame,
          diameter: s.diameter,
          turns: s.turns,
          height: s.height,
          section: s.section,
          size: s.size,
          hand: s.hand,
          operation: s.operation,
          ...(s.operation !== "new" ? { targets: targets as string[] } : {}),
        },
        id,
        bodyId,
        i++,
      );
      out = { ...out, features: out.features.map((f) => (f.id === id ? { ...f, name: s.name, ...(s.exprs ? { exprs: s.exprs } : {}) } : f)) };
      if (s.body) bodies.set(s.body, bodyId);
      note(s.from, id);
      continue;
    }
    if (s.kind === "shell") {
      const built = await build(out);
      const found = s.faces.length ? facesAt(built, s.faces) : bodyOf(built, bodies.get(s.body ?? ""));
      if (!found) throw new Error(`${s.name}: its faces weren't found on the rebuilt body`);
      const id = newId("f");
      out = addFinish(
        out,
        {
          type: "shell",
          part: found.part,
          refs: found.refs,
          size: s.size,
          ...(s.outside ? { outside: true } : {}),
          ...(found.names ? { names: found.names } : {}),
        },
        id,
        i++,
      );
      out = { ...out, features: out.features.map((f) => (f.id === id ? { ...f, name: s.name, ...(s.exprs ? { exprs: s.exprs } : {}) } : f)) };
      note(s.from, id);
      continue;
    }
    if (s.kind !== "extrude") {
      const built = await build(out);
      const found = edgesAt(built, s.edges);
      if (!found) throw new Error(`${s.name}: its edges weren't found on the rebuilt body`);
      const id = newId("f");
      out = addFinish(out, { type: s.kind, part: found.part, refs: found.refs, size: s.size, ...(found.names ? { names: found.names } : {}) }, id, i++);
      out = { ...out, features: out.features.map((f) => (f.id === id ? { ...f, name: s.name, ...(s.exprs ? { exprs: s.exprs } : {}) } : f)) };
      note(s.from, id);
      continue;
    }
    const targets = s.targets.map((t) => bodies.get(t));
    if (targets.some((t) => !t)) throw new Error(`${s.name} changes a body that isn't there`);
    const id = newId("f");
    const body = newId();
    out = addExtrude(
      out,
      {
        sketch: ids.sketches[s.sketch]!,
        seeds: s.seeds,
        split: true,
        distance: s.distance,
        direction: s.direction,
        ...(s.distance2 !== undefined ? { distance2: s.distance2 } : {}),
        ...(s.all ? { extent: "all" as const } : {}),
        ...(s.startOffset !== undefined ? { start: "offset" as const, startOffset: s.startOffset } : {}),
        ...(s.taper ? { taper: s.taper } : {}),
        ...(s.thin ? { thin: s.thin, thickness: s.thickness } : {}),
        ...(s.lines ? { lines: s.lines } : {}),
        ...(s.surface ? { surface: true as const } : {}),
        operation: s.operation,
        ...(targets.length ? { target: targets[0], targets: targets as string[] } : {}),
      },
      id,
      body,
      i++,
    );
    out = {
      ...out,
      features: out.features.map((f) => {
        if (f.id !== id || f.type !== "extrude") return f;
        const named = s.body ? (names.get(s.body) ?? `Body ${++n}`) : f.body.name;
        return { ...f, name: s.name, body: { ...f.body, name: named }, ...(s.exprs ? { exprs: s.exprs } : {}) };
      }),
    };
    if (s.body) bodies.set(s.body, body);
    note(s.from, id);
  }
  // Fusion's components, named as Fusion has them, holding their bodies; parents first so children nest in them.
  const links = new Map<string, string>();
  for (const k of plan.components ?? []) {
    const parts = k.bodies.map((b) => bodies.get(b)).filter((x): x is string => !!x);
    const parent = k.parent ? links.get(k.parent) : undefined;
    if (!parts.length && !(plan.components ?? []).some((x) => x.parent === k.id)) continue;
    const id = newId("f");
    out = makeComponent(out, parts, id, at === undefined ? undefined : i++, parent, k.name);
    links.set(k.id, id);
  }
  return { doc: out, bodies };
}

type Measured = { name: string; volume: number; centroid?: number[]; area?: number; bbox?: { min: number[]; max: number[] }; solids?: number };

/**
 * Whether the rebuilt bodies are Fusion's: as many solids, and each one's volume within 0.2% and centre within 0.01 mm
 * of the one with its name (or, nameless, of one not yet matched). Surfaces are matched all together, by their area and
 * the box round them, as the exact import may hold several of Fusion's surfaces as one body. `expected` are the exact
 * bodies as release 1 brings them.
 */
export function sameBodies(built: Measured[], expected: Measured[]): boolean {
  // A surface holds no solid; one closed all round still reports the volume inside it, so go by that.
  const sheet = (b: Measured) => (b.solids === 0 || Math.abs(b.volume) < 1e-9) && (b.area ?? 0) > 0;
  const builtSheets = built.filter(sheet);
  const wantSheets = expected.filter(sheet);
  if (builtSheets.length || wantSheets.length) {
    if (!builtSheets.length || !wantSheets.length || !sameSheets(builtSheets, wantSheets)) return false;
    built = built.filter((b) => !sheet(b));
    expected = expected.filter((b) => !sheet(b));
    if (!built.length && !expected.length) return true;
  }
  if (built.length !== expected.length || !built.length) return false;
  const left = [...expected];
  // Within 0.2%: the bodies Fusion's file holds are themselves a little off where it stores a curve as a fitted spline
  // (a coil's wire comes out 0.14% over the volume Fusion reports).
  const close = (a: number, b: number) => Math.abs(a - b) <= Math.max(1e-3, 2e-3 * Math.abs(b));
  const there = (a?: number[], b?: number[]) =>
    !a || !b || Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!) <= 0.01 + 1e-4 * Math.hypot(b[0]!, b[1]!, b[2]!);
  const same = (b: (typeof built)[number], e: (typeof expected)[number]) => close(b.volume, e.volume) && there(b.centroid, e.centroid);
  for (const b of built) {
    let k = left.findIndex((e) => e.name === b.name && same(b, e));
    if (k < 0) k = left.findIndex((e) => same(b, e));
    if (k < 0) return false;
    left.splice(k, 1);
  }
  return true;
}

/** Surfaces, all together: the same area within 0.2%, and the same box round them within 0.01 mm. */
function sameSheets(built: Measured[], expected: Measured[]): boolean {
  const area = (bs: Measured[]) => bs.reduce((s, b) => s + (b.area ?? 0), 0);
  const box = (bs: Measured[]) =>
    [0, 1, 2].map((k) => [Math.min(...bs.map((b) => b.bbox?.min[k] ?? Infinity)), Math.max(...bs.map((b) => b.bbox?.max[k] ?? -Infinity))]);
  const [a, b] = [area(built), area(expected)];
  if (Math.abs(a - b) > Math.max(1e-3, 2e-3 * b)) return false;
  const [x, y] = [box(built), box(expected)];
  return x.every((r, k) => r.every((v, j) => Math.abs(v - y[k]![j]!) <= 0.01 + 1e-4 * Math.abs(y[k]![j]!)));
}

/**
 * The edges Fusion picked, found on one built body by where they are: each edge whose ends are the witness's ends and
 * that passes through its point. All must be on one body, each found once.
 */
export function edgesAt(bodies: EdgeBody[], want: Witness[]): { part: string; refs: number[]; names?: string[] } | null {
  for (const b of bodies) {
    const found = want.map((w) => edgeAt(b.mesh, w));
    if (!found.length || found.some((e) => e < 0)) continue;
    const refs = [...new Set(found)];
    const names = b.names ? refs.map((r) => b.names!.edges[r] ?? "") : undefined;
    return { part: b.id, refs, ...(names && names.every(Boolean) ? { names } : {}) };
  }
  return null;
}

/**
 * The flat faces Fusion picked, found on one built body by their plane: each face whose triangles all lie on the
 * witness's plane and face its way. All must be on one body.
 */
export function facesAt(bodies: EdgeBody[], want: FaceWitness[]): { part: string; refs: number[]; names?: string[] } | null {
  for (const b of bodies) {
    const found = want.map((w) => faceAt(b.mesh, w));
    if (!found.length || found.some((f) => f < 0)) continue;
    const refs = [...new Set(found)];
    const names = b.names?.faces ? refs.map((r) => b.names!.faces![r] ?? "") : undefined;
    return { part: b.id, refs, ...(names && names.every(Boolean) ? { names } : {}) };
  }
  return null;
}

function bodyOf(bodies: EdgeBody[], id: string | undefined): { part: string; refs: number[]; names?: string[] } | null {
  const b = id ? bodies.find((x) => x.id === id) : bodies.length === 1 ? bodies[0] : undefined;
  return b ? { part: b.id, refs: [] } : null;
}

/** The face on the witness's plane, preferring one that faces along its normal (Fusion's may point either way). */
function faceAt(m: BodyMesh, w: FaceWitness): number {
  const n = Math.hypot(...w.normal) || 1;
  const nn = w.normal.map((x) => x / n) as [number, number, number];
  const faces = m.faceTris.length - 1;
  let other = -1;
  for (let f = 0; f < faces; f++) {
    const a = m.faceTris[f]!;
    const z = m.faceTris[f + 1]!;
    if (z <= a) continue;
    let on = true;
    let way = 0;
    for (let t = a; t < z && on; t++) {
      const q = [0, 1, 2].map((j) => {
        const k = m.indices[t * 3 + j]!;
        return [m.positions[k * 3]!, m.positions[k * 3 + 1]!, m.positions[k * 3 + 2]!] as const;
      });
      for (const p of q) if (Math.abs((p[0] - w.origin[0]) * nn[0] + (p[1] - w.origin[1]) * nn[1] + (p[2] - w.origin[2]) * nn[2]) > TOL) on = false;
      const u = [q[1]![0] - q[0]![0], q[1]![1] - q[0]![1], q[1]![2] - q[0]![2]];
      const v = [q[2]![0] - q[0]![0], q[2]![1] - q[0]![1], q[2]![2] - q[0]![2]];
      way += (u[1]! * v[2]! - u[2]! * v[1]!) * nn[0] + (u[2]! * v[0]! - u[0]! * v[2]!) * nn[1] + (u[0]! * v[1]! - u[1]! * v[0]!) * nn[2];
    }
    if (!on) continue;
    if (way > 0) return f;
    if (other < 0) other = f;
  }
  return other;
}

/** How far a point may sit from an edge drawn as chords and still be on it, mm. */
const TOL = 0.1;

function edgeAt(m: BodyMesh, w: Witness): number {
  const p = m.edgePositions;
  const n = m.edgeSegs.length - 1;
  let best = -1;
  let bestD = TOL;
  for (let e = 0; e < n; e++) {
    const a = m.edgeSegs[e]!;
    const z = m.edgeSegs[e + 1]!;
    if (z <= a) continue;
    const first: [number, number, number] = [p[a * 6]!, p[a * 6 + 1]!, p[a * 6 + 2]!];
    const last: [number, number, number] = [p[(z - 1) * 6 + 3]!, p[(z - 1) * 6 + 4]!, p[(z - 1) * 6 + 5]!];
    if (w.ends.length === 2 && !w.ends.every((q) => near(q, first) || near(q, last))) continue;
    let d = Infinity;
    for (let s = a; s < z; s++) d = Math.min(d, toSegment(w.point, p, s * 6));
    if (d < bestD) {
      bestD = d;
      best = e;
    }
  }
  return best;
}

const near = (a: number[], b: number[]) => Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!) < TOL;

function toSegment(q: number[], p: Float32Array, o: number): number {
  const ax = p[o]!,
    ay = p[o + 1]!,
    az = p[o + 2]!;
  const dx = p[o + 3]! - ax,
    dy = p[o + 4]! - ay,
    dz = p[o + 5]! - az;
  const l = dx * dx + dy * dy + dz * dz;
  const t = l ? Math.max(0, Math.min(1, ((q[0]! - ax) * dx + (q[1]! - ay) * dy + (q[2]! - az) * dz) / l)) : 0;
  return Math.hypot(q[0]! - ax - t * dx, q[1]! - ay - t * dy, q[2]! - az - t * dz);
}

/** A build, as much of it as checking a rebuild needs. */
export interface Built {
  bodies: (EdgeBody & { measure: { volume: number; centroid?: number[]; area?: number; bbox?: { min: number[]; max: number[] }; solids?: number } })[];
  failed: [string, string][];
}

export type Rebuilt = { doc: ModelDoc; bodies: Map<string, string>; steps: number } | { reason: string };

/**
 * Fusion's steps rebuilt as BetterCad's, kept only when they make the same bodies as Fusion did: `exact` is the design
 * as release 1 brings it (the bodies as one import), built to compare against. Each is built on an empty model.
 */
export async function tryRebuild(c: Converted, plan: Plan, exact: ModelDoc, build: (doc: ModelDoc) => Promise<Built>): Promise<Rebuilt> {
  const want = await build(exact);
  const sketches = c.sketches.map(() => newId("f"));
  let made: { doc: ModelDoc; bodies: Map<string, string> };
  try {
    made = await rebuiltDesign(newDoc(exact.name), c, plan, { sketches }, async (d) => (await build(d)).bodies);
  } catch (e) {
    return { reason: (e as Error).message };
  }
  const got = await build(made.doc);
  if (got.failed.length) return { reason: `${got.failed[0]![1]}` };
  const named = (b: Built["bodies"][number], d: ModelDoc) => ({
    name: bodyName(d, b.id),
    volume: b.measure.volume,
    centroid: b.measure.centroid,
    area: b.measure.area,
    bbox: b.measure.bbox,
    solids: b.measure.solids,
  });
  if (
    !sameBodies(
      got.bodies.map((b) => named(b, made.doc)),
      want.bodies.map((b) => named(b, exact)),
    )
  )
    return { reason: "the rebuilt bodies didn't match Fusion's" };
  return { ...made, steps: plan.steps.length };
}

function bodyName(d: ModelDoc, id: string): string {
  for (const f of d.features) {
    if (f.type === "extrude" && f.body.id === id) return f.body.name;
    if (f.type === "import") {
      const b = f.bodies.find((x) => x.id === id);
      if (b) return b.name;
    }
  }
  return "";
}
