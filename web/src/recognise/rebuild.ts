import { Draft, planeFrame, profiles, regions, type Frame, type Sketch, type Vec2, type WorldPlane } from "@bettercad/sketch";
import { autoCandidates, keepUseful, traceCurves, type Solved } from "@bettercad/sketch/auto";
import { addExtrude, addSketch, newId, profileAt, seedOf, setLook, updateSketch, type ModelDoc } from "@bettercad/kernel/document";
import { sectionFit, sectionOutlines, type Fitted, type Outline, type SectionMesh } from "../sketch/meshSection";

/**
 * Rebuild as a sketch and an extrude (#454). Many printed parts are a flat outline pushed to a thickness: plates,
 * brackets, mounts. For those an imported mesh can be made again the way it would have been modelled, as a sketch of
 * the outline with sizes on it and an Extrude step, so the outline itself can be changed. Pure maths on the drawn
 * triangles and the sketch; the solver is handed in.
 */

/** A mesh that is one outline pushed straight along a world axis. */
export interface FlatSided {
  plane: WorldPlane;
  /** Where its base sits along the plane's normal, mm. */
  offset: number;
  thickness: number;
  /** The outline, fitted, in the sketch's X and Y. */
  pieces: Fitted[];
  /** What the outline is made of, for a message: "4 lines and 2 circles". */
  what: string;
  /** The outline's area times the thickness, and the mesh's own volume, mm³. */
  volume: number;
  meshVolume: number;
}

/** The area inside a set of outlines, counting a loop inside another as a hole, and their length round. */
function measure(outlines: Outline[]): { area: number; length: number } | null {
  if (!outlines.length || outlines.some((o) => !o.closed)) return null;
  const signed = (p: Vec2[]) => p.reduce((s, a, i) => s + (a[0] * p[(i + 1) % p.length]![1] - p[(i + 1) % p.length]![0] * a[1]) / 2, 0);
  const inside = (q: Vec2, p: Vec2[]) => {
    let odd = false;
    for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
      const [a, b] = [p[i]!, p[j]!];
      if (a[1] > q[1] !== b[1] > q[1] && q[0] < ((b[0] - a[0]) * (q[1] - a[1])) / (b[1] - a[1]) + a[0]) odd = !odd;
    }
    return odd;
  };
  let area = 0;
  let length = 0;
  outlines.forEach((o, i) => {
    const depth = outlines.filter((other, k) => k !== i && inside(o.pts[0]!, other.pts)).length;
    area += (depth % 2 ? -1 : 1) * Math.abs(signed(o.pts));
    length += o.pts.reduce((s, a, k) => s + Math.hypot(a[0] - o.pts[(k + 1) % o.pts.length]![0], a[1] - o.pts[(k + 1) % o.pts.length]![1]), 0);
  });
  return { area, length };
}

/** How closely the outline must match up the part, and the outline's volume match the mesh's, to call it flat-sided. */
const SAME = 0.005;
const VOLUME = 0.02;

/**
 * Whether a mesh is flat-sided, and how: along one of the world's axes its cut is the same outline at a fifth, a half
 * and four fifths of the way up, and that outline times the thickness is the mesh's volume (so rims with small
 * chamfers or fillets pass, and anything stepped, tapered or sculpted does not). When more than one axis fits, as on a
 * plain block, the thinnest way wins: a plate is sketched on its face. Null when it is not.
 */
export function flatSided(mesh: SectionMesh): FlatSided | null {
  const { positions: p, indices, matrix: m } = mesh;
  const at = (i: number): [number, number, number] => {
    const [x, y, z] = [p[i * 3]!, p[i * 3 + 1]!, p[i * 3 + 2]!];
    return m
      ? [m[0]! * x + m[4]! * y + m[8]! * z + m[12]!, m[1]! * x + m[5]! * y + m[9]! * z + m[13]!, m[2]! * x + m[6]! * y + m[10]! * z + m[14]!]
      : [x, y, z];
  };
  // The mesh's volume, by the tetrahedra its triangles make with the origin.
  let six = 0;
  for (let t = 0; t < indices.length; t += 3) {
    const [a, b, c] = [at(indices[t]!), at(indices[t + 1]!), at(indices[t + 2]!)];
    six += a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0]);
  }
  const meshVolume = Math.abs(six) / 6;
  if (!(meshVolume > 1e-9)) return null;
  let best: FlatSided | null = null;
  for (const plane of ["XY", "XZ", "YZ"] as WorldPlane[]) {
    const n = planeFrame({ kind: "world", plane, offset: 0 }).normal;
    let [lo, hi] = [Infinity, -Infinity];
    for (let i = 0; i < p.length / 3; i++) {
      const v = at(i);
      const h = v[0] * n[0] + v[1] * n[1] + v[2] * n[2];
      [lo, hi] = [Math.min(lo, h), Math.max(hi, h)];
    }
    const thickness = hi - lo;
    if (!(thickness > 1e-6) || (best && thickness >= best.thickness)) continue;
    const frame = (f: number): Frame => planeFrame({ kind: "world", plane, offset: lo + thickness * f });
    const cuts = [0.2, 0.5, 0.8].map((f) => measure(sectionOutlines(mesh, frame(f))));
    const mid = cuts[1];
    if (!mid || cuts.some((c) => !c || Math.abs(c.area - mid.area) > SAME * mid.area || Math.abs(c.length - mid.length) > SAME * mid.length)) continue;
    const volume = mid.area * thickness;
    if (Math.abs(volume - meshVolume) > VOLUME * meshVolume) continue;
    const fit = sectionFit(mesh, frame(0.5));
    if (!fit) continue;
    best = { plane, offset: lo, thickness, pieces: fit.pieces, what: fit.what, volume, meshVolume };
  }
  return best;
}

/** A size rounded for a sketch: to a thousandth of a millimetre, which is finer than a mesh holds. */
const tidy = (v: number) => Math.round(v * 1000) / 1000 + 0;

/**
 * The sketch of a flat-sided part: its outline traced as free geometry, the constraints that plainly hold, then sizes
 * (each circle's diameter, each arc's radius, each line's length) and one fixed corner, each kept only where it takes
 * away a degree of freedom, so the sketch ends as constrained as its shape allows and nothing is said twice.
 */
export function rebuiltSketch(base: Sketch, flat: FlatSided, solve: (s: Sketch) => Solved): { sketch: Sketch; seeds: Vec2[]; dof: number } {
  const traced = traceCurves(base, flat.pieces);
  let sketch = keepUseful(solve, traced.sketch, autoCandidates(traced.sketch, traced.ids)).sketch;
  let dof = solve(sketch).dof;
  const keep = (next: Sketch) => {
    const r = solve(next);
    if ((r.status === "ok" || r.status === "redundant") && r.dof < dof) [sketch, dof] = [next, r.dof];
  };
  // Round sizes first: they are what people change. Then lengths, longest first, and a corner to hold it all in place.
  const curves = traced.ids.map((id) => sketch.entities.find((e) => e.id === id)!);
  for (const e of curves)
    if (e.kind === "circle" || e.kind === "arc") {
      const d = new Draft(sketch);
      const kind = e.kind === "circle" ? "diameter" : "radius";
      d.dimension(kind, [e.id], tidy(e.kind === "circle" ? e.r * 2 : e.r));
      keep(d.done().sketch);
    }
  const xy = (id: string): Vec2 => {
    const q = sketch.entities.find((e) => e.id === id);
    return q?.kind === "point" ? [q.x, q.y] : [0, 0];
  };
  const lines = curves.flatMap((e) => (e.kind === "line" ? [{ id: e.id, a: e.a, len: Math.hypot(xy(e.a)[0] - xy(e.b)[0], xy(e.a)[1] - xy(e.b)[1]) }] : []));
  // Hold the lowest, leftmost corner (or a circle's centre, when there are no lines).
  const points = sketch.entities.flatMap((e) => (e.kind === "point" ? [e] : []));
  const corner = [...points].sort((a, b) => a.y - b.y || a.x - b.x)[0];
  if (corner) {
    const d = new Draft(sketch);
    d.constrain({ type: "fix", p: corner.id });
    keep(d.done().sketch);
  }
  // Where each hole is, across and up from that corner: the sizes people change to move a hole.
  if (corner)
    for (const e of curves)
      if (e.kind === "circle")
        for (const kind of ["distanceX", "distanceY"] as const) {
          if (!dof) break;
          const d = new Draft(sketch);
          const c = xy(e.c);
          d.dimension(kind, [corner.id, e.c], tidy(Math.abs(kind === "distanceX" ? c[0] - corner.x : c[1] - corner.y)));
          keep(d.done().sketch);
        }
  for (const l of lines.sort((a, b) => b.len - a.len)) {
    if (!dof) break;
    const d = new Draft(sketch);
    d.dimension("length", [l.id], tidy(l.len));
    keep(d.done().sketch);
  }
  // What Extrude fills: the regions inside the outline and outside its holes.
  const solid = profiles(sketch).profiles;
  const seeds = regions(sketch, { split: true })
    .map(seedOf)
    .filter((s) => profileAt(solid, s));
  return { sketch, seeds, dof };
}

/**
 * Adds the two steps: a sketch on the part's base and an Extrude of it to the part's thickness, as a new body. The
 * mesh stays in the model with its eye off, as Convert leaves it, so the two can be compared.
 */
export function addRebuilt(
  doc: ModelDoc,
  at: number | undefined,
  flat: FlatSided,
  solve: (s: Sketch) => Solved,
  part: { id: string; name: string },
): { doc: ModelDoc; body: string; dof: number } | string {
  const sketchId = newId("f");
  let d = addSketch(doc, { kind: "world", plane: flat.plane, offset: tidy(flat.offset) }, sketchId, at);
  const step = d.features.find((f) => f.id === sketchId);
  if (step?.type !== "sketch") return "The sketch could not be made";
  const built = rebuiltSketch(step.sketch, flat, solve);
  if (!built.seeds.length) return "The outline did not close, so there is nothing to extrude";
  d = updateSketch(d, sketchId, () => built.sketch);
  const body = newId();
  d = addExtrude(
    d,
    { sketch: sketchId, seeds: built.seeds, split: true, distance: tidy(flat.thickness), direction: "one", operation: "new" },
    newId("f"),
    body,
    at === undefined ? undefined : at + 1,
  );
  d = {
    ...d,
    features: d.features.map((f) => (f.type === "extrude" && f.body.id === body ? { ...f, body: { ...f.body, name: `${part.name} (rebuilt)` } } : f)),
  };
  d = setLook(d, [part.id], () => ({ hidden: true }));
  return { doc: d, body, dof: built.dof };
}
