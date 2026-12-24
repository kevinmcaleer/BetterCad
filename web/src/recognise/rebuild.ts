import { Draft, newSketch, planeFrame, profiles, regions, type Frame, type Sketch, type Vec2, type WorldPlane } from "@bettercad/sketch";
import { autoCandidates, keepUseful, traceCurves, type Solved } from "@bettercad/sketch/auto";
import { addExtrude, addHole, addSketch, newId, profileAt, seedOf, setLook, updateSketch, type ModelDoc } from "@bettercad/kernel/document";
import { fitOutlines, sectionOutlines, type Fitted, type Outline, type SectionMesh } from "../sketch/meshSection";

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
  /** Round holes down (or up) through the layers, taken out of their outlines to come back as Hole steps. */
  holes: Drilled[];
  /** Features cut in from the side afterwards: a hole drilled across, a chamfered or rounded edge. */
  cuts: SideCut[];
  /** The whole height, mm. */
  thickness: number;
  /** The first layer's outline, for a message. */
  what: string;
  /** The layers' outlines times their thicknesses, and the mesh's own volume, mm³. */
  volume: number;
  meshVolume: number;
}

/** A feature cut from the side: a closed profile on the plane square to its direction, pushed through the part. */
export interface SideCut {
  plane: WorldPlane;
  /** Where the profile sits along that plane's normal, and how far it is pushed, mm. */
  offset: number;
  distance: number;
  pieces: Fitted[];
  what: string;
}

/**
 * Round holes that are alike, drilled from one face: the same size and depth, and a counterbore when the hole is
 * wider at its mouth.
 */
export interface Drilled {
  /** The face they start on, along the plane's normal, and whether they are drilled down from above it. */
  offset: number;
  down: boolean;
  /** Their centres in the layers' own X and Y. */
  points: Vec2[];
  diameter: number;
  /** mm into the face, or null for right through. */
  depth: number | null;
  head?: { diameter: number; depth: number };
}

/** More layers or side cuts than this is not a part someone drew as a few extrudes. */
const MAX_LAYERS = 8;
const MAX_CUTS = 12;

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

type V3 = [number, number, number];

/** The world plane square to each world axis, X, Y and Z. */
const SQUARE_TO: WorldPlane[] = ["YZ", "XZ", "XY"];

/** A frame's own Y: its normal crossed with its X. */
const frameY = (f: Frame): V3 => [
  f.normal[1] * f.x[2] - f.normal[2] * f.x[1],
  f.normal[2] * f.x[0] - f.normal[0] * f.x[2],
  f.normal[0] * f.x[1] - f.normal[1] * f.x[0],
];
const dot = (a: readonly number[], b: readonly number[]) => a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]!;

/** Whether q is inside a closed run of points, by crossings. */
function within(q: Vec2, p: Vec2[]): boolean {
  let odd = false;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
    const [a, b] = [p[i]!, p[j]!];
    if (a[1] > q[1] !== b[1] > q[1] && q[0] < ((b[0] - a[0]) * (q[1] - a[1])) / (b[1] - a[1]) + a[0]) odd = !odd;
  }
  return odd;
}
const signedArea = (p: Vec2[]) => p.reduce((s, a, i) => s + (a[0] * p[(i + 1) % p.length]![1] - p[(i + 1) % p.length]![0] * a[1]) / 2, 0);

/** A side feature as it was read off the mesh, before fitting. */
interface SideRead {
  /** The world axis it runs along: 0, 1 or 2. */
  axis: number;
  /** Its closed profile in the frame square to that axis, and how far it runs along the frame's normal. */
  profile: Vec2[];
  from: number;
  to: number;
  /** For a profile that was open (a corner cut): flat walls that stand where the corner was, as triangles. */
  walls: V3[][];
}

/**
 * Reads one side feature from its wall triangles: their shadow on the plane square to the feature's axis is its
 * profile. A closed profile is a hole or pocket from the side. An open one must start and end on the part's own
 * bounding box, and is a corner cut away (a chamfer, a rounded edge, a ramp): it is closed round the outside of the
 * box, a `margin` beyond it so the cut clears the part. Null when the profile is neither.
 */
function sideRead(tris: { c: V3[]; n: V3 }[], axis: number, all: { c: V3[] }[], margin: number, eps: number): SideRead | null {
  const f = planeFrame({ kind: "world", plane: SQUARE_TO[axis]!, offset: 0 });
  const fy = frameY(f);
  const flat = (v: V3): Vec2 => [dot(v, f.x) - dot(f.origin, f.x), dot(v, fy) - dot(f.origin, fy)];
  const high = (v: V3) => dot(v, f.normal) - dot(f.origin, f.normal);
  let [x0, y0, x1, y1, h0, h1] = [Infinity, Infinity, -Infinity, -Infinity, Infinity, -Infinity];
  for (const t of all)
    for (const c of t.c) {
      const [x, y] = flat(c);
      [x0, y0, x1, y1] = [Math.min(x0, x), Math.min(y0, y), Math.max(x1, x), Math.max(y1, y)];
      [h0, h1] = [Math.min(h0, high(c)), Math.max(h1, high(c))];
    }
  // The profile's pieces: each wall triangle's shadow is a short straight run between two or three points.
  const ids = new Map<string, number>();
  const pts: Vec2[] = [];
  const id = (q: Vec2) => {
    const key = `${Math.round(q[0] / eps)},${Math.round(q[1] / eps)}`;
    let k = ids.get(key);
    if (k === undefined) {
      ids.set(key, (k = pts.length));
      pts.push(q);
    }
    return k;
  };
  const next = new Map<number, Set<number>>();
  const out = new Map<string, Vec2>();
  let [from, to] = [Infinity, -Infinity];
  for (const t of tris) {
    for (const c of t.c) [from, to] = [Math.min(from, high(c)), Math.max(to, high(c))];
    const ks = [...new Set(t.c.map((c) => id(flat(c))))];
    if (ks.length < 2) continue;
    const base = pts[ks[0]!]!;
    const far = ks.reduce((a, k) => (Math.hypot(pts[k]![0] - base[0], pts[k]![1] - base[1]) > Math.hypot(pts[a]![0] - base[0], pts[a]![1] - base[1]) ? k : a));
    const way: Vec2 = [pts[far]![0] - base[0], pts[far]![1] - base[1]];
    ks.sort((a, b) => (pts[a]![0] - base[0]) * way[0] + (pts[a]![1] - base[1]) * way[1] - ((pts[b]![0] - base[0]) * way[0] + (pts[b]![1] - base[1]) * way[1]));
    for (let i = 0; i + 1 < ks.length; i++) {
      const [a, b] = [ks[i]!, ks[i + 1]!];
      (next.get(a) ?? next.set(a, new Set()).get(a)!).add(b);
      (next.get(b) ?? next.set(b, new Set()).get(b)!).add(a);
      out.set(`${Math.min(a, b)},${Math.max(a, b)}`, [dot(t.n, f.x), dot(t.n, fy)]);
    }
  }
  if ([...next.values()].some((s) => s.size > 2)) return null;
  const ends = [...next.keys()].filter((k) => next.get(k)!.size === 1);
  if (ends.length !== 0 && ends.length !== 2) return null;
  const chain = [ends[0] ?? [...next.keys()][0]!];
  const seen = new Set(chain);
  for (;;) {
    const step = [...next.get(chain[chain.length - 1]!)!].find((k) => !seen.has(k));
    if (step === undefined) break;
    seen.add(step);
    chain.push(step);
  }
  if (seen.size !== next.size || chain.length < 2) return null;
  // Through the part's own end: carry on a margin past it, so the cut leaves no skin.
  const span = { from: from <= h0 + eps ? h0 - margin : from, to: to >= h1 - eps ? h1 + margin : to };
  const line = chain.map((k) => pts[k]!);
  if (!ends.length) return chain.length < 3 ? null : { axis, profile: line, ...span, walls: [] };

  // Open: both ends on the box. Close it round the box's outside, on the side the walls face.
  const side = (q: Vec2) =>
    Math.abs(q[1] - y0) <= eps ? 0 : Math.abs(q[0] - x1) <= eps ? 1 : Math.abs(q[1] - y1) <= eps ? 2 : Math.abs(q[0] - x0) <= eps ? 3 : -1;
  const [first, last] = [line[0]!, line[line.length - 1]!];
  const [sa, sb] = [side(first), side(last)];
  if (sa < 0 || sb < 0) return null;
  /** From p on side `s` of a box grown by `grow`, counter-clockwise to q on side `e`: both pushed out to it, and its corners between. */
  const round = (p: Vec2, s: number, q: Vec2, e: number, grow: number): Vec2[] => {
    const box = [x0 - grow, y0 - grow, x1 + grow, y1 + grow];
    const corner: Vec2[] = [
      [box[2]!, box[1]!],
      [box[2]!, box[3]!],
      [box[0]!, box[3]!],
      [box[0]!, box[1]!],
    ];
    const push = (v: Vec2, on: number): Vec2 => (on === 0 ? [v[0], box[1]!] : on === 1 ? [box[2]!, v[1]] : on === 2 ? [v[0], box[3]!] : [box[0]!, v[1]]);
    // How far along its side, counter-clockwise: bottom runs +x, right +y, top -x, left -y.
    const run = (v: Vec2, on: number) => (on === 0 ? v[0] : on === 1 ? v[1] : on === 2 ? -v[0] : -v[1]);
    const path = [push(p, s)];
    let on = s;
    if (s === e && run(q, e) < run(p, s)) {
      path.push(corner[on]!);
      on = (on + 1) % 4;
    }
    while (on !== e) {
      path.push(corner[on]!);
      on = (on + 1) % 4;
    }
    path.push(push(q, e));
    return path;
  };
  const mid = Math.floor((chain.length - 1) / 2);
  const [ka, kb] = [chain[mid]!, chain[mid + 1]!];
  const face = out.get(`${Math.min(ka, kb)},${Math.max(ka, kb)}`)!;
  const size = Math.hypot(face[0], face[1]) || 1;
  const reach = Math.hypot(x1 - x0, y1 - y0) * 1e-3;
  const probe: Vec2 = [(pts[ka]![0] + pts[kb]![0]) / 2 + (face[0] / size) * reach, (pts[ka]![1] + pts[kb]![1]) / 2 + (face[1] / size) * reach];
  const ways = (grow: number) => [round(last, sb, first, sa, grow), round(first, sa, last, sb, grow).reverse()];
  const grown = ways(margin).map((w) => [...line, ...w]);
  const picks = grown.map((g) => within(probe, g));
  if (picks[0] === picks[1]) return null;
  const pick = picks[0] ? 0 : 1;
  const tight = [last, ...ways(0)[pick]!, first];
  const lift = (q: Vec2, h: number): V3 => [0, 1, 2].map((i) => f.origin[i]! + f.x[i]! * q[0] + fy[i]! * q[1] + f.normal[i]! * h) as V3;
  const walls: V3[][] = [];
  for (let i = 0; i + 1 < tight.length; i++) {
    const [a, b] = [tight[i]!, tight[i + 1]!];
    if (Math.hypot(a[0] - b[0], a[1] - b[1]) <= eps) continue;
    walls.push([lift(a, from), lift(b, from), lift(b, to)], [lift(a, from), lift(b, to), lift(a, to)]);
  }
  return { axis, profile: grown[pick]!, ...span, walls };
}

/**
 * Joins the loose ends of a cut that side features left open. Where a hole from the side comes out through a flat
 * face, or a corner was cut away, the outline has a gap that runs straight along that face: two loose ends level with
 * each other across the feature's axis (`ways`, in the cut's own X and Y). Nearest pairs first. A loop with no area
 * (a blind hole's floor, joined to itself) is dropped. Null when an end is left over.
 */
function healed(outlines: Outline[], ways: Vec2[], eps: number): Outline[] | null {
  const done = outlines.filter((o) => o.closed);
  const open = outlines.filter((o) => !o.closed).map((o) => [...o.pts]);
  const level = (a: Vec2, b: Vec2) => ways.some((w) => Math.abs((a[0] - b[0]) * w[0] + (a[1] - b[1]) * w[1]) <= eps);
  while (open.length) {
    let best: { i: number; j: number; ei: number; ej: number; d: number } | null = null;
    for (let i = 0; i < open.length; i++)
      for (let j = i; j < open.length; j++)
        for (const ei of [0, 1])
          for (const ej of [0, 1]) {
            if (i === j && ei >= ej) continue;
            const [a, b] = [open[i]![ei ? open[i]!.length - 1 : 0]!, open[j]![ej ? open[j]!.length - 1 : 0]!];
            const d = Math.hypot(a[0] - b[0], a[1] - b[1]);
            if (level(a, b) && (!best || d < best.d)) best = { i, j, ei, ej, d };
          }
    if (!best) return null;
    if (best.i === best.j) {
      done.push({ pts: open[best.i]!, closed: true });
      open.splice(best.i, 1);
      continue;
    }
    // Lay the first so the join is at its end, and the second so it is at its start.
    const a = best.ei ? open[best.i]! : [...open[best.i]!].reverse();
    const b = best.ej ? [...open[best.j]!].reverse() : open[best.j]!;
    open.splice(best.j, 1);
    open.splice(best.i, 1, [...a, ...b]);
  }
  return done.filter((o) => o.pts.length >= 3 && Math.abs(signedArea(o.pts)) > eps * eps);
}

/**
 * Whether a mesh is flat-sided, and how. Along one of the world's axes its level faces (the flat ones square to the
 * axis) split it into layers, and in each layer its cut is the same outline at a fifth, a half and four fifths of the
 * way up. A plate is one layer; a stepped part, or one with a pocket or a blind hole, is a few.
 *
 * Faces that are neither level nor upright are side features: each must run straight along one of the other two
 * axes (a hole drilled from the side, a chamfered or rounded edge), and becomes a cut from that side. The layers are
 * read with those features healed over, as the part stood before they were cut.
 *
 * The proof is in the volume. With no side features the outlines times their thicknesses must add up to the mesh's
 * volume (so rims with small chamfers or fillets pass, and anything tapered or sculpted does not). With them, points
 * scattered through the part's box must fall inside or outside the rebuilt shape just as they do the mesh.
 *
 * When more than one axis fits, the one with the fewest side cuts wins, then the fewest layers, then the thinnest: a
 * plate is sketched on its face. Null when it is not flat-sided.
 */
export function flatSided(mesh: SectionMesh): FlatSided | null {
  const { positions: p, indices, matrix: m } = mesh;
  const at = (i: number): V3 => {
    const [x, y, z] = [p[i * 3]!, p[i * 3 + 1]!, p[i * 3 + 2]!];
    return m
      ? [m[0]! * x + m[4]! * y + m[8]! * z + m[12]!, m[1]! * x + m[5]! * y + m[9]! * z + m[13]!, m[2]! * x + m[6]! * y + m[10]! * z + m[14]!]
      : [x, y, z];
  };
  // Each triangle's corners and its area vector (its normal, as long as twice its area), and the mesh's volume by
  // the tetrahedra its triangles make with the origin.
  const tris: { c: V3[]; n: V3 }[] = [];
  let six = 0;
  const [low, top]: V3[] = [
    [Infinity, Infinity, Infinity],
    [-Infinity, -Infinity, -Infinity],
  ];
  for (let t = 0; t < indices.length; t += 3) {
    const [a, b, c] = [at(indices[t]!), at(indices[t + 1]!), at(indices[t + 2]!)];
    six += a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0]);
    const [u, v] = [
      [b[0] - a[0], b[1] - a[1], b[2] - a[2]],
      [c[0] - a[0], c[1] - a[1], c[2] - a[2]],
    ];
    tris.push({ c: [a, b, c], n: [u[1]! * v[2]! - u[2]! * v[1]!, u[2]! * v[0]! - u[0]! * v[2]!, u[0]! * v[1]! - u[1]! * v[0]!] });
    for (const q of [a, b, c]) for (let i = 0; i < 3; i++) [low[i], top[i]] = [Math.min(low[i]!, q[i]!), Math.max(top[i]!, q[i]!)];
  }
  const meshVolume = Math.abs(six) / 6;
  if (!(meshVolume > 1e-9)) return null;
  const diag = Math.hypot(top[0] - low[0], top[1] - low[1], top[2] - low[2]);
  const eps = Math.max(1e-6, diag * 1e-5);
  // How far a side cut carries on past the part: enough to clear it, small enough to read in the sketch.
  const margin = Math.max(0.5, Math.ceil(diag * 0.04) / 2);
  let best: FlatSided | null = null;
  const better = (cuts: number, layers: number, thickness: number) =>
    !best ||
    cuts < best.cuts.length ||
    (cuts === best.cuts.length && (layers < best.layers.length || (layers === best.layers.length && thickness < best.thickness)));
  for (const plane of ["XY", "XZ", "YZ"] as WorldPlane[]) {
    const base = planeFrame({ kind: "world", plane, offset: 0 });
    const n = base.normal;
    const main = SQUARE_TO.indexOf(plane);
    const along = (v: readonly number[]) => v[0]! * n[0] + v[1]! * n[1] + v[2]! * n[2];
    let [lo, hi] = [Infinity, -Infinity];
    // The level faces: triangles square to the axis, gathered by height with their area. And the side features'
    // triangles: neither level nor upright, each running along one of the other two axes.
    const level: { h: number; area: number }[] = [];
    let flatArea = 0;
    const kept: { c: V3[]; n: V3 }[] = [];
    const side: { t: { c: V3[]; n: V3 }; axis: number }[] = [];
    let fits = true;
    for (const t of tris) {
      for (const c of t.c) [lo, hi] = [Math.min(lo, along(c)), Math.max(hi, along(c))];
      const twice = Math.hypot(...t.n);
      if (twice <= 1e-12) continue;
      const lean = Math.abs(along(t.n));
      if (lean > 0.99999 * twice) {
        level.push({ h: (along(t.c[0]!) + along(t.c[1]!) + along(t.c[2]!)) / 3, area: twice / 2 });
        flatArea += twice / 2;
      }
      if (lean > 0.99999 * twice || lean < 1e-4 * twice) {
        kept.push(t);
        continue;
      }
      const axis = [0, 1, 2].find((i) => i !== main && Math.abs(t.n[i]!) < 1e-4 * twice);
      if (axis === undefined) {
        fits = false;
        break;
      }
      side.push({ t, axis });
    }
    const thickness = hi - lo;
    if (!fits || !(thickness > 1e-6)) continue;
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

    // Side features: the triangles that touch, along the same axis, are one feature.
    const reads: SideRead[] = [];
    if (side.length) {
      const group = side.map((_s, i) => i);
      const find = (i: number): number => (group[i] === i ? i : (group[i] = find(group[i]!)));
      const owner = new Map<string, number>();
      side.forEach((s, i) => {
        for (const c of s.t.c) {
          const key = `${s.axis}:${Math.round(c[0] * 1e4)},${Math.round(c[1] * 1e4)},${Math.round(c[2] * 1e4)}`;
          const o = owner.get(key);
          if (o === undefined) owner.set(key, i);
          else group[find(i)] = find(o);
        }
      });
      const sets = new Map<number, number[]>();
      side.forEach((_s, i) => (sets.get(find(i)) ?? sets.set(find(i), []).get(find(i))!).push(i));
      if (sets.size > MAX_CUTS) continue;
      for (const members of sets.values()) {
        const read = sideRead(
          members.map((i) => side[i]!.t),
          side[members[0]!]!.axis,
          tris,
          margin,
          eps,
        );
        if (!read) break;
        reads.push(read);
      }
      if (reads.length !== sets.size) continue;
    }
    if (!better(reads.length, cuts.length - 1, thickness)) continue;

    // The mesh to cut for the layers: without the side features, and with a wall where each cut corner was.
    let whole = mesh;
    if (reads.length) {
      const flatPts: number[] = [];
      for (const t of [...kept.map((k) => k.c), ...reads.flatMap((r) => r.walls)]) for (const c of t) flatPts.push(c[0], c[1], c[2]);
      whole = { positions: flatPts, indices: flatPts.map((_v, i) => i).slice(0, flatPts.length / 3) };
    }
    const by = frameY(base);
    const ways = [...new Set(reads.map((r) => r.axis))].map((a): Vec2 => [base.x[a]!, by[a]!]);
    const cut = (offset: number) => {
      const got = sectionOutlines(whole, planeFrame({ kind: "world", plane, offset }));
      return reads.length ? healed(got, ways, eps) : got;
    };
    const layers: Layer[] = [];
    const raw: Outline[][] = [];
    let volume = 0;
    for (let k = 0; k + 1 < cuts.length; k++) {
      const [from, deep] = [cuts[k]!, cuts[k + 1]! - cuts[k]!];
      const three = [0.2, 0.5, 0.8].map((f) => cut(from + deep * f));
      const sizes = three.map((c) => (c ? measure(c) : null));
      const mid = sizes[1];
      if (!mid || sizes.some((c) => !c || Math.abs(c.area - mid.area) > SAME * mid.area || Math.abs(c.length - mid.length) > SAME * mid.length)) break;
      const fit = fitOutlines(three[1]!);
      if (!fit) break;
      volume += mid.area * deep;
      raw.push(three[1]!);
      layers.push({ offset: from, thickness: deep, pieces: fit.pieces, what: fit.what });
    }
    if (layers.length !== cuts.length - 1) continue;
    if (!reads.length) {
      if (Math.abs(volume - meshVolume) > VOLUME * meshVolume) continue;
      best = { plane, ...drilled(layers, raw, eps), cuts: [], thickness, what: layers[0]!.what, volume, meshVolume };
      continue;
    }

    // Proof by points: scattered through the box, each must be in the mesh just when it is in the layers and in no cut.
    const frames = reads.map((r) => {
      const f = planeFrame({ kind: "world", plane: SQUARE_TO[r.axis]!, offset: 0 });
      return { f, fy: frameY(f) };
    });
    const model = (q: V3) => {
      const h = along(q) - along(base.origin);
      const k = cuts.findIndex((c, i) => i + 1 < cuts.length && h >= c && h < cuts[i + 1]!);
      if (k < 0) return false;
      const flat: Vec2 = [dot(q, base.x) - dot(base.origin, base.x), dot(q, by) - dot(base.origin, by)];
      if (raw[k]!.filter((o) => within(flat, o.pts)).length % 2 === 0) return false;
      return !reads.some((r, i) => {
        const { f, fy } = frames[i]!;
        const up = dot(q, f.normal) - dot(f.origin, f.normal);
        return up >= r.from && up <= r.to && within([dot(q, f.x) - dot(f.origin, f.x), dot(q, fy) - dot(f.origin, fy)], r.profile);
      });
    };
    const count = Math.round(Math.min(400, Math.max(80, 4e7 / tris.length)));
    let seed = 12345;
    const rand = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff) * 0.98 + 0.01;
    let [wrong, inside] = [0, 0];
    for (let i = 0; i < count; i++) {
      const q: V3 = [low[0] + (top[0] - low[0]) * rand(), low[1] + (top[1] - low[1]) * rand(), low[2] + (top[2] - low[2]) * rand()];
      const real = inMesh(tris, q);
      if (real) inside++;
      if (real !== model(q)) wrong++;
    }
    if (wrong > Math.max(1, count * 0.01) || !inside) continue;
    const sideCuts: SideCut[] = [];
    for (const r of reads) {
      const fit = fitOutlines([{ pts: r.profile, closed: true }]);
      if (!fit) break;
      sideCuts.push({ plane: SQUARE_TO[r.axis]!, offset: r.from, distance: r.to - r.from, pieces: fit.pieces, what: fit.what });
    }
    if (sideCuts.length !== reads.length) continue;
    // The cuts' own volumes are not worked out here: the points above stand in for the volume check.
    best = { plane, ...drilled(layers, raw, eps), cuts: sideCuts, thickness, what: layers[0]!.what, volume: meshVolume, meshVolume };
  }
  return best;
}

/**
 * Takes the round holes out of the layers' outlines, to come back as Hole steps: they are what people change most, and
 * a Hole step has screw sizes and a counterbore, where a circle in a sketch is only a circle.
 *
 * A hole is a run of layers with a circle at the same centre, each a hole in its layer and not an island. It must be
 * open at one end at least (the end of the part, or nothing over its centre in the next layer), and one width all
 * the way, or wider at its mouth: a counterbore. Anything else (a closed pocket, a hole wider inside) stays in the
 * sketches as it was.
 */
function drilled(layers: Layer[], raw: Outline[][], eps: number): { layers: Layer[]; holes: Drilled[] } {
  const solid = (k: number, c: Vec2) => raw[k]!.filter((o) => within(c, o.pts)).length % 2 === 1;
  const same = (a: number, b: number) => Math.abs(a - b) <= Math.max(eps * 10, 1e-3 * Math.max(a, b));
  // Each hole's circle in each layer, by where its centre is.
  type Ring = Extract<Fitted, { kind: "circle" }>;
  const columns = new Map<string, { c: Vec2; rings: (Ring | undefined)[] }>();
  layers.forEach((l, k) => {
    for (const f of l.pieces) {
      // A hole, not an outline or an island: just outside its rim is the part. Its middle would not tell them
      // apart, as a tube's outside and its bore are both round the same point.
      if (f.kind !== "circle") continue;
      const rim: Vec2 = [f.c[0] + f.r + Math.max(eps * 10, f.r * 0.01), f.c[1]];
      if (raw[k]!.filter((o) => within(rim, o.pts)).length % 2 !== 1) continue;
      const key = `${Math.round(f.c[0] / (eps * 100))},${Math.round(f.c[1] / (eps * 100))}`;
      const col = columns.get(key) ?? columns.set(key, { c: f.c, rings: layers.map(() => undefined) }).get(key)!;
      col.rings[k] = f;
    }
  });
  const used = new Set<Fitted>();
  const found: (Omit<Drilled, "points"> & { point: Vec2 })[] = [];
  for (const { c, rings } of columns.values()) {
    for (let a = 0; a < rings.length; a++) {
      if (!rings[a]) continue;
      let b = a;
      while (b + 1 < rings.length && rings[b + 1]) b++;
      const run = rings.slice(a, b + 1) as Ring[];
      const [above, below] = [b === rings.length - 1 || !solid(b + 1, c), a === 0 || !solid(a - 1, c)];
      const from = a;
      a = b;
      if (!above && !below) continue;
      // Its widths from the mouth in: from above unless it is closed there, or it is wider at the bottom.
      const down = above && !(below && run[0]!.r > run[run.length - 1]!.r && !same(run[0]!.r, run[run.length - 1]!.r));
      const order = run.map((ring, i) => ({ r: ring.r, deep: layers[from + i]!.thickness }));
      if (down) order.reverse();
      const steps: { r: number; deep: number }[] = [];
      for (const o of order) {
        const last = steps[steps.length - 1];
        if (last && same(last.r, o.r)) last.deep += o.deep;
        else steps.push({ ...o });
      }
      if (steps.length > 2 || (steps.length === 2 && steps[0]!.r < steps[1]!.r)) continue;
      const deep = steps.reduce((sum, st) => sum + st.deep, 0);
      // Right through when it comes out of the far end of the part, however short the part is there.
      const through = down ? from === 0 : b === rings.length - 1;
      const shaft = steps[steps.length - 1]!;
      found.push({
        offset: down ? layers[b]!.offset + layers[b]!.thickness : layers[from]!.offset,
        down,
        point: c,
        diameter: shaft.r * 2,
        depth: through ? null : deep,
        ...(steps.length === 2 ? { head: { diameter: steps[0]!.r * 2, depth: steps[0]!.deep } } : {}),
      });
      for (const ring of run) used.add(ring);
    }
  }
  // Holes that are alike are one step.
  const holes: Drilled[] = [];
  const like = (a: number | null | undefined, b: number | null | undefined) => (typeof a === "number" && typeof b === "number" ? same(a, b) : a === b);
  for (const { point, ...h } of found) {
    const twin = holes.find(
      (g) =>
        g.down === h.down &&
        like(g.offset, h.offset) &&
        like(g.diameter, h.diameter) &&
        like(g.depth, h.depth) &&
        like(g.head?.diameter, h.head?.diameter) &&
        like(g.head?.depth, h.head?.depth),
    );
    if (twin) twin.points.push(point);
    else holes.push({ ...h, points: [point] });
  }
  return { layers: layers.map((l) => ({ ...l, pieces: l.pieces.filter((f) => !used.has(f)) })), holes };
}

/** Whether a point is inside a closed mesh: a ray from it, in no special direction, leaves through an odd number of triangles. */
function inMesh(tris: { c: V3[] }[], q: V3): boolean {
  const d: V3 = [0.5377, 0.6219, 0.569];
  let hits = 0;
  for (const t of tris) {
    const [a, b, c] = t.c as [V3, V3, V3];
    const e1: V3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const e2: V3 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const pv: V3 = [d[1] * e2[2] - d[2] * e2[1], d[2] * e2[0] - d[0] * e2[2], d[0] * e2[1] - d[1] * e2[0]];
    const det = dot(e1, pv);
    if (Math.abs(det) < 1e-18) continue;
    const tv: V3 = [q[0] - a[0], q[1] - a[1], q[2] - a[2]];
    const u = dot(tv, pv) / det;
    if (u < 0 || u > 1) continue;
    const qv: V3 = [tv[1] * e1[2] - tv[2] * e1[1], tv[2] * e1[0] - tv[0] * e1[2], tv[0] * e1[1] - tv[1] * e1[0]];
    const v = dot(d, qv) / det;
    if (v < 0 || u + v > 1) continue;
    if (dot(e2, qv) / det > 0) hits++;
  }
  return hits % 2 === 1;
}

/** A size rounded for a sketch: to a thousandth of a millimetre, which is finer than a mesh holds. */
const tidy = (v: number) => Math.round(v * 1000) / 1000 + 0;

/**
 * The sketch of a flat-sided part: its outline traced as free geometry, the constraints that plainly hold, then sizes
 * (each circle's diameter, each arc's radius, each line's length) and one fixed corner, each kept only where it takes
 * away a degree of freedom, so the sketch ends as constrained as its shape allows and nothing is said twice.
 */
export function rebuiltSketch(base: Sketch, pieces: Fitted[], solve: (s: Sketch) => Solved): Drawn {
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
  // What is still loose is placed from the corner, across and up: a pocket or an island that touches nothing else,
  // a sloping line's far end. Plain sizes, but they hold the sketch, and each can be changed.
  // One point of each run of joined curves first: placing that is most often all a loose run needs.
  const run = new Map<string, string>();
  const head = (id: string): string => {
    const up = run.get(id);
    if (up === undefined || up === id) return id;
    const top = head(up);
    run.set(id, top);
    return top;
  };
  for (const e of curves) {
    const ends = e.kind === "line" ? [e.a, e.b] : e.kind === "arc" ? [e.a, e.b, e.c] : [];
    for (const q of ends.slice(1)) run.set(head(q), head(ends[0]!));
  }
  const firsts = new Set<string>();
  const byId = new Map(points.map((q) => [q.id, q]));
  // Then the ends that lengths and radii leave loose: where an arc starts and stops, and the ends of sloping lines.
  const loose = curves.flatMap((e) => {
    if (e.kind === "arc") return [e.a, e.b];
    if (e.kind !== "line") return [];
    const [a, b] = [xy(e.a), xy(e.b)];
    return Math.abs(a[0] - b[0]) > 1e-6 && Math.abs(a[1] - b[1]) > 1e-6 ? [e.a, e.b] : [];
  });
  const order = [
    ...points.filter((q) => !firsts.has(head(q.id)) && !!firsts.add(head(q.id))),
    ...loose.flatMap((id) => (byId.has(id) ? [byId.get(id)!] : [])),
    ...points,
  ];
  if (corner)
    for (const q of order) {
      if (!dof) break;
      if (q.id === corner.id) continue;
      for (const kind of ["distanceX", "distanceY"] as const) {
        if (!dof) break;
        const far = Math.abs(kind === "distanceX" ? q.x - corner.x : q.y - corner.y);
        if (far < 1e-6) continue;
        const d = new Draft(sketch);
        d.dimension(kind, [corner.id, q.id], tidy(far));
        keep(d.done().sketch);
      }
    }
  // What Extrude fills: the regions inside the outline and outside its holes.
  const solid = profiles(sketch).profiles;
  const seeds = regions(sketch, { split: true })
    .map(seedOf)
    .filter((s) => profileAt(solid, s));
  return { sketch, seeds, dof };
}

/** A rebuilt sketch: its curves, constraints and sizes, where Extrude fills it, and the freedom it has left. */
export interface Drawn {
  sketch: Sketch;
  seeds: Vec2[];
  dof: number;
}

/**
 * Draws every sketch of a rebuild ahead of adding the steps, one at a time with a pause between, so the page can say
 * how far it has got: a busy outline takes a few seconds to hold with sizes. In `addRebuilt`'s order: layers, then
 * side cuts.
 */
export async function drawRebuilt(flat: FlatSided, solve: (s: Sketch) => Solved, onStep?: (now: number, of: number) => void): Promise<Drawn[]> {
  const all = [...flat.layers, ...flat.cuts];
  const out: Drawn[] = [];
  for (const [i, one] of all.entries()) {
    onStep?.(i + 1, all.length);
    await new Promise((r) => setTimeout(r, 0));
    out.push(rebuiltSketch(newSketch(), one.pieces, solve));
  }
  return out;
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
  drawn?: Drawn[],
): { doc: ModelDoc; body: string; dof: number } | string {
  // A sketch drawn ahead goes onto the step's own sketch, which carries its plane and name.
  let used = 0;
  const draw = (base: Sketch, pieces: Fitted[]): Drawn => {
    const ready = drawn?.[used++];
    return ready
      ? { ...ready, sketch: { ...base, entities: ready.sketch.entities, constraints: ready.sketch.constraints, dimensions: ready.sketch.dimensions } }
      : rebuiltSketch(base, pieces, solve);
  };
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
    const built = draw(made.sketch, layer.pieces);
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
  // Holes after the layers they are drilled through, and before the cuts from the side.
  const base = planeFrame({ kind: "world", plane: flat.plane, offset: 0 });
  for (const h of flat.holes) {
    // Drilled up from underneath, the face looks the other way, and so its Y runs the other way too.
    const normal = base.normal.map((v) => (h.down ? v : -v)) as V3;
    d = addHole(
      d,
      {
        part: body,
        frame: { origin: base.origin.map((v, i) => tidy(v + base.normal[i]! * h.offset)) as V3, x: base.x, normal },
        points: h.points.map(([x, y]): Vec2 => [tidy(x), tidy(h.down ? y : -y)]),
        size: "custom",
        fit: "normal",
        diameter: tidy(h.diameter),
        head: h.head ? "counterbore" : "none",
        ...(h.head ? { headSize: { diameter: tidy(h.head.diameter), depth: tidy(h.head.depth) } } : {}),
        depth: h.depth === null ? null : tidy(h.depth),
      },
      newId("f"),
      step(),
    );
  }
  for (const cut of flat.cuts) {
    const sketchId = newId("f");
    d = addSketch(d, { kind: "world", plane: cut.plane, offset: tidy(cut.offset) }, sketchId, step());
    const made = d.features.find((f) => f.id === sketchId);
    if (made?.type !== "sketch") return "The sketch could not be made";
    const built = draw(made.sketch, cut.pieces);
    if (!built.seeds.length) return "A side cut's outline did not close, so it cannot be cut";
    dof += built.dof;
    d = updateSketch(d, sketchId, () => built.sketch);
    d = addExtrude(
      d,
      { sketch: sketchId, seeds: built.seeds, split: true, distance: tidy(cut.distance), direction: "one", operation: "cut", target: body, targets: [body] },
      newId("f"),
      newId(),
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
