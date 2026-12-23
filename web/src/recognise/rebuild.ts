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

/** One layer of a flat-sided part: an outline pushed straight up from `offset` by `thickness`. */
export interface Layer {
  /** Where its base sits along the plane's normal, mm. */
  offset: number;
  thickness: number;
  /** The outline, fitted, in the sketch's X and Y. */
  pieces: Fitted[];
  /** What the outline is made of, for a message: "4 lines and 2 circles". */
  what: string;
}

/**
 * A mesh that is flat outlines pushed straight along a world axis: one for a plate, several stacked for a stepped
 * part or one with pockets and blind holes, each layer between two of its level faces.
 */
export interface FlatSided {
  plane: WorldPlane;
  /** Bottom first. */
  layers: Layer[];
  /** The whole height, mm. */
  thickness: number;
  /** The first layer's outline, for a message. */
  what: string;
  /** The layers' outlines times their thicknesses, and the mesh's own volume, mm³. */
  volume: number;
  meshVolume: number;
}

/** More layers than this is not a part someone drew as a few extrudes. */
const MAX_LAYERS = 8;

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
 * Whether a mesh is flat-sided, and how. Along one of the world's axes its level faces (the flat ones square to the
 * axis) split it into layers, and in each layer its cut is the same outline at a fifth, a half and four fifths of the
 * way up; and the outlines times their thicknesses add up to the mesh's volume (so rims with small chamfers or
 * fillets pass, and anything tapered or sculpted does not). A plate is one layer; a stepped part, or one with a pocket
 * or a blind hole, is a few. When more than one axis fits, the one with the fewest layers wins, then the thinnest: a
 * plate is sketched on its face. Null when it is not.
 */
export function flatSided(mesh: SectionMesh): FlatSided | null {
  const { positions: p, indices, matrix: m } = mesh;
  const at = (i: number): [number, number, number] => {
    const [x, y, z] = [p[i * 3]!, p[i * 3 + 1]!, p[i * 3 + 2]!];
    return m
      ? [m[0]! * x + m[4]! * y + m[8]! * z + m[12]!, m[1]! * x + m[5]! * y + m[9]! * z + m[13]!, m[2]! * x + m[6]! * y + m[10]! * z + m[14]!]
      : [x, y, z];
  };
  // Each triangle's corners and its area vector (its normal, as long as twice its area), and the mesh's volume by
  // the tetrahedra its triangles make with the origin.
  const tris: { c: [number, number, number][]; n: [number, number, number] }[] = [];
  let six = 0;
  for (let t = 0; t < indices.length; t += 3) {
    const [a, b, c] = [at(indices[t]!), at(indices[t + 1]!), at(indices[t + 2]!)];
    six += a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0]);
    const [u, v] = [
      [b[0] - a[0], b[1] - a[1], b[2] - a[2]],
      [c[0] - a[0], c[1] - a[1], c[2] - a[2]],
    ];
    tris.push({ c: [a, b, c], n: [u[1]! * v[2]! - u[2]! * v[1]!, u[2]! * v[0]! - u[0]! * v[2]!, u[0]! * v[1]! - u[1]! * v[0]!] });
  }
  const meshVolume = Math.abs(six) / 6;
  if (!(meshVolume > 1e-9)) return null;
  let best: FlatSided | null = null;
  for (const plane of ["XY", "XZ", "YZ"] as WorldPlane[]) {
    const n = planeFrame({ kind: "world", plane, offset: 0 }).normal;
    const along = (v: [number, number, number]) => v[0] * n[0] + v[1] * n[1] + v[2] * n[2];
    let [lo, hi] = [Infinity, -Infinity];
    // The level faces: triangles square to the axis, gathered by height with their area.
    const level: { h: number; area: number }[] = [];
    let flatArea = 0;
    for (const t of tris) {
      for (const c of t.c) [lo, hi] = [Math.min(lo, along(c)), Math.max(hi, along(c))];
      const twice = Math.hypot(...t.n);
      if (twice > 1e-12 && Math.abs(along(t.n)) > 0.99999 * twice) {
        level.push({ h: (along(t.c[0]) + along(t.c[1]) + along(t.c[2])) / 3, area: twice / 2 });
        flatArea += twice / 2;
      }
    }
    const thickness = hi - lo;
    if (!(thickness > 1e-6)) continue;
    const near = Math.max(1e-6, thickness * 1e-4);
    level.sort((a, b) => a.h - b.h);
    const heights: { h: number; area: number }[] = [];
    for (const l of level) {
      const last = heights[heights.length - 1];
      if (last && l.h - last.h <= near) last.area += l.area;
      else heights.push({ ...l });
    }
    // A level counts when it is a real face, not a sliver: a thousandth of all the level area. The ends always count.
    const cuts = [lo, ...heights.filter((l) => l.area > flatArea * 1e-3 && l.h - lo > near && hi - l.h > near).map((l) => l.h), hi];
    if (cuts.length - 1 > MAX_LAYERS) continue;
    if (best && (cuts.length - 1 > best.layers.length || (cuts.length - 1 === best.layers.length && thickness >= best.thickness))) continue;
    const layers: Layer[] = [];
    let volume = 0;
    for (let k = 0; k + 1 < cuts.length; k++) {
      const [from, deep] = [cuts[k]!, cuts[k + 1]! - cuts[k]!];
      const frame = (f: number): Frame => planeFrame({ kind: "world", plane, offset: from + deep * f });
      const three = [0.2, 0.5, 0.8].map((f) => measure(sectionOutlines(mesh, frame(f))));
      const mid = three[1];
      if (!mid || three.some((c) => !c || Math.abs(c.area - mid.area) > SAME * mid.area || Math.abs(c.length - mid.length) > SAME * mid.length)) break;
      const fit = sectionFit(mesh, frame(0.5));
      if (!fit) break;
      volume += mid.area * deep;
      layers.push({ offset: from, thickness: deep, pieces: fit.pieces, what: fit.what });
    }
    if (layers.length !== cuts.length - 1 || Math.abs(volume - meshVolume) > VOLUME * meshVolume) continue;
    best = { plane, layers, thickness, what: layers[0]!.what, volume, meshVolume };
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
export function rebuiltSketch(base: Sketch, pieces: Fitted[], solve: (s: Sketch) => Solved): { sketch: Sketch; seeds: Vec2[]; dof: number } {
  const traced = traceCurves(base, pieces);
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
 * Adds the steps: for each layer a sketch on its base and an Extrude of it to its thickness, the first as a new body
 * and the rest joined to it. The mesh stays in the model with its eye off, as Convert leaves it, so the two can be
 * compared.
 */
export function addRebuilt(
  doc: ModelDoc,
  at: number | undefined,
  flat: FlatSided,
  solve: (s: Sketch) => Solved,
  part: { id: string; name: string },
): { doc: ModelDoc; body: string; dof: number } | string {
  const body = newId();
  let d = doc;
  let next = at;
  let dof = 0;
  const step = () => {
    const i = next;
    if (next !== undefined) next++;
    return i;
  };
  for (const [k, layer] of flat.layers.entries()) {
    const sketchId = newId("f");
    d = addSketch(d, { kind: "world", plane: flat.plane, offset: tidy(layer.offset) }, sketchId, step());
    const made = d.features.find((f) => f.id === sketchId);
    if (made?.type !== "sketch") return "The sketch could not be made";
    const built = rebuiltSketch(made.sketch, layer.pieces, solve);
    if (!built.seeds.length) return "The outline did not close, so there is nothing to extrude";
    dof += built.dof;
    d = updateSketch(d, sketchId, () => built.sketch);
    d = addExtrude(
      d,
      {
        sketch: sketchId,
        seeds: built.seeds,
        split: true,
        distance: tidy(layer.thickness),
        direction: "one",
        operation: k ? "join" : "new",
        ...(k ? { target: body, targets: [body] } : {}),
      },
      newId("f"),
      k ? newId() : body,
      step(),
    );
  }
  d = {
    ...d,
    features: d.features.map((f) => (f.type === "extrude" && f.body.id === body ? { ...f, body: { ...f.body, name: `${part.name} (rebuilt)` } } : f)),
  };
  d = setLook(d, [part.id], () => ({ hidden: true }));
  return { doc: d, body, dof };
}
