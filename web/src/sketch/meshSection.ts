import { circleFrom3, dist, toWorld, type Frame, type ModelCurve, type Vec2, type Vec3 } from "@bettercad/sketch";

/**
 * Where a sketch's plane cuts a body (#898): the outline of the cut, as curves to bring into the sketch. The body's
 * drawn triangles are cut one by one, the pieces chained into outlines, and each outline split into the fewest
 * straight lines and arcs that follow it within a tolerance, so a hole comes in as a circle and a slot as two lines
 * and two arcs, not as a hundred short lines. Pure maths on the mesh, so it works on an imported STL as on a solid.
 */

/** A drawn mesh: x, y, z per corner and three corners per triangle, with the 4 × 4 matrix (column-major) that places it. */
export interface SectionMesh {
  positions: ArrayLike<number>;
  indices: ArrayLike<number>;
  matrix?: ArrayLike<number> | null;
}

/** An outline of the cut in the sketch's own X and Y. A closed one does not repeat its first point. */
export interface Outline {
  pts: Vec2[];
  closed: boolean;
}

const frameY = (f: Frame): Vec3 => [
  f.normal[1] * f.x[2] - f.normal[2] * f.x[1],
  f.normal[2] * f.x[0] - f.normal[0] * f.x[2],
  f.normal[0] * f.x[1] - f.normal[1] * f.x[0],
];

/** Cuts the mesh with the frame's plane and chains the cut into outlines, in the sketch's coordinates. */
export function sectionOutlines(mesh: SectionMesh, frame: Frame): Outline[] {
  const { positions: p, indices, matrix: m } = mesh;
  const y = frameY(frame);
  const n = p.length / 3;
  // Each corner in the sketch's frame: x, y in the plane and h, its height off it.
  const sx = new Float64Array(n);
  const sy = new Float64Array(n);
  const h = new Float64Array(n);
  const id = new Uint32Array(n);
  const ids = new Map<string, number>();
  for (let i = 0; i < n; i++) {
    let [x, yy, z] = [p[i * 3]!, p[i * 3 + 1]!, p[i * 3 + 2]!];
    if (m)
      [x, yy, z] = [m[0]! * x + m[4]! * yy + m[8]! * z + m[12]!, m[1]! * x + m[5]! * yy + m[9]! * z + m[13]!, m[2]! * x + m[6]! * yy + m[10]! * z + m[14]!];
    const d: Vec3 = [x - frame.origin[0], yy - frame.origin[1], z - frame.origin[2]];
    sx[i] = d[0] * frame.x[0] + d[1] * frame.x[1] + d[2] * frame.x[2];
    sy[i] = d[0] * y[0] + d[1] * y[1] + d[2] * y[2];
    const up = d[0] * frame.normal[0] + d[1] * frame.normal[1] + d[2] * frame.normal[2];
    // A corner dead on the plane counts as just above it, so every cut crosses an edge and never runs along one.
    h[i] = Math.abs(up) < 1e-7 ? 1e-7 : up;
    const key = `${Math.round(x * 1e4)},${Math.round(yy * 1e4)},${Math.round(z * 1e4)}`;
    let k = ids.get(key);
    if (k === undefined) ids.set(key, (k = ids.size));
    id[i] = k;
  }
  // Each triangle the plane passes through gives one piece, between the two of its edges that cross the plane. A
  // crossing is named by its edge's two corners, so neighbouring triangles agree on it exactly.
  const count = ids.size;
  const at = new Map<number, Vec2>();
  const next = new Map<number, number[]>();
  const link = (a: number, b: number) => {
    (next.get(a) ?? next.set(a, []).get(a)!).push(b);
    (next.get(b) ?? next.set(b, []).get(b)!).push(a);
  };
  for (let t = 0; t < indices.length; t += 3) {
    const c = [indices[t]!, indices[t + 1]!, indices[t + 2]!];
    const cuts: number[] = [];
    for (let k = 0; k < 3; k++) {
      const a = c[k]!;
      const b = c[(k + 1) % 3]!;
      if (h[a]! > 0 === h[b]! > 0) continue;
      const [lo, hi] = id[a]! < id[b]! ? [id[a]!, id[b]!] : [id[b]!, id[a]!];
      const key = lo * count + hi;
      if (!at.has(key)) {
        const s = h[a]! / (h[a]! - h[b]!);
        at.set(key, [sx[a]! + (sx[b]! - sx[a]!) * s, sy[a]! + (sy[b]! - sy[a]!) * s]);
      }
      cuts.push(key);
    }
    if (cuts.length === 2 && cuts[0] !== cuts[1]) link(cuts[0]!, cuts[1]!);
  }
  // Walk the pieces end to end: from each loose end first (an open outline), then round what is left (closed ones).
  const used = new Set<number>();
  const walk = (start: number): number[] => {
    const out = [start];
    used.add(start);
    let here = start;
    for (;;) {
      const to = next.get(here)!.find((k) => !used.has(k));
      if (to === undefined) break;
      used.add(to);
      out.push(to);
      here = to;
    }
    return out;
  };
  const outlines: Outline[] = [];
  const tidy = (keys: number[], closed: boolean) => {
    const pts: Vec2[] = [];
    for (const k of keys) {
      const q = at.get(k)!;
      if (!pts.length || dist(q, pts[pts.length - 1]!) > 1e-6) pts.push(q);
    }
    if (closed && pts.length > 1 && dist(pts[0]!, pts[pts.length - 1]!) <= 1e-6) pts.pop();
    if (pts.length >= (closed ? 3 : 2)) outlines.push({ pts, closed });
  };
  for (const [k, list] of next) if (list.length === 1 && !used.has(k)) tidy(walk(k), false);
  for (const k of next.keys()) if (!used.has(k)) tidy(walk(k), true);
  return outlines;
}

/** One fitted piece of an outline: a straight line, an arc through `mid`, or a whole circle. */
export type Fitted =
  { kind: "line"; a: Vec2; b: Vec2 } | { kind: "arc"; a: Vec2; mid: Vec2; b: Vec2; c: Vec2; r: number } | { kind: "circle"; c: Vec2; r: number };

/** How far point q is from the line through a and b. */
const offLine = (q: Vec2, a: Vec2, b: Vec2) => {
  const u: Vec2 = [b[0] - a[0], b[1] - a[1]];
  const len = Math.hypot(u[0], u[1]);
  return len > 1e-12 ? Math.abs(u[0] * (q[1] - a[1]) - u[1] * (q[0] - a[0])) / len : dist(q, a);
};

/**
 * Whether corners `from` to `to` of an outline are round: on the circle `c`, as closely as a mesh's facets leave them.
 * A mesh draws a round wall as flat facets of about one width, so along a cut its corners are evenly spaced and sit
 * on the circle or a little inside it, by up to a facet's sag. So no side may be much longer than the usual one (a
 * straight side that leads into a fillet is not part of the fillet), none may span more than an eighth of a turn
 * (the four corners of a square notch lie on a circle too), and the slack is the sag of the longest side.
 */
function round(pts: Vec2[], from: number, to: number, c: { c: Vec2; r: number }, tol: number, closed = false): boolean {
  const sides: number[] = [];
  for (let k = from; k < (closed ? to + 1 : to); k++) sides.push(dist(pts[k]!, pts[k === to ? from : k + 1]!));
  const longest = Math.max(...sides);
  const usual = [...sides].sort((x, y) => x - y)[(sides.length - 1) >> 1]!;
  if (longest > 2.5 * usual || longest > 2 * c.r * Math.sin(Math.PI / 8)) return false;
  // A facet's sag is its width squared over eight radii; four times that covers a ball's facets, which curve two ways.
  const slack = Math.max(tol, Math.min(0.02 * c.r, (longest * longest) / (2 * c.r)));
  for (let k = from; k <= to; k++) if (Math.abs(dist(pts[k]!, c.c) - c.r) > slack) return false;
  return true;
}

/**
 * Splits an outline into the fewest lines and arcs that follow it. First its corners are found: the longest straight
 * runs within `tol` mm, which also drops the points a cut leaves along a flat facet. Then runs of four or more corners
 * that are round (see `round`) become arcs, and a closed outline whose corners are all round is one circle.
 */
export function fitOutline(o: Outline, tol: number): Fitted[] {
  /** The corners of a run of points: from each, the furthest point a straight line reaches within the tolerance. */
  const corners = (pts: Vec2[]): Vec2[] => {
    const out = [pts[0]!];
    let i = 0;
    while (i < pts.length - 1) {
      let line = i + 1;
      while (line + 1 < pts.length) {
        let ok = dist(pts[i]!, pts[line + 1]!) > tol;
        for (let k = i + 1; k <= line && ok; k++) ok = offLine(pts[k]!, pts[i]!, pts[line + 1]!) <= tol;
        if (!ok) break;
        line++;
      }
      out.push(pts[line]!);
      i = line;
    }
    return out;
  };
  /** Lines and arcs along corners, and how many corners the first piece took (a true join, to start again from). */
  const pass = (cs: Vec2[]): { out: Fitted[]; firstEnd: number } => {
    const out: Fitted[] = [];
    let i = 0;
    let firstEnd = 0;
    while (i < cs.length - 1) {
      let arc = -1;
      let found: { c: Vec2; r: number } | null = null;
      for (let end = i + 3; end < cs.length; end++) {
        const c = circleFrom3(cs[i]!, cs[(i + end) >> 1]!, cs[end]!);
        if (!c || dist(cs[i]!, cs[end]!) <= tol || !round(cs, i, end, c, tol)) break;
        arc = end;
        found = c;
      }
      // A straight side about as long as a facet, leading into the arc or out of it, passes as part of it. It shows
      // against the circle through the rest: it is off that circle by far more than the rest are.
      const stray = (lo: number, hi: number, end: number): boolean => {
        if (hi - lo < 4) return false;
        const c = circleFrom3(cs[lo]!, cs[(lo + hi) >> 1]!, cs[hi]!);
        if (!c) return false;
        let sum = 0;
        for (let k = lo; k <= hi; k++) sum += (dist(cs[k]!, c.c) - c.r) ** 2;
        return Math.abs(dist(cs[end]!, c.c) - c.r) > Math.max(tol, 3 * Math.sqrt(sum / (hi - lo + 1)));
      };
      if (found && stray(i + 1, arc, i)) found = null;
      else if (found && stray(i, arc - 1, arc)) {
        arc--;
        found = circleFrom3(cs[i]!, cs[(i + arc) >> 1]!, cs[arc]!);
      }
      if (found) out.push({ kind: "arc", a: cs[i]!, mid: cs[(i + arc) >> 1]!, b: cs[arc]!, c: found.c, r: found.r });
      else out.push({ kind: "line", a: cs[i]!, b: cs[i + 1]! });
      i = found ? arc : i + 1;
      if (!firstEnd) firstEnd = i;
    }
    return { out, firstEnd };
  };
  if (!o.closed) return pass(corners(o.pts)).out;

  // Closed: start at the sharpest turn, so no line is cut in two by where the outline happened to begin.
  const n = o.pts.length;
  let best = 0;
  let sharpest = -1;
  for (let i = 0; i < n; i++) {
    const [a, b, c] = [o.pts[(i + n - 1) % n]!, o.pts[i]!, o.pts[(i + 1) % n]!];
    const turn = Math.abs(
      Math.atan2((b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]), (b[0] - a[0]) * (c[0] - b[0]) + (b[1] - a[1]) * (c[1] - b[1])),
    );
    if (turn > sharpest + 1e-9) [sharpest, best] = [turn, i];
  }
  // The corners, without the start said twice.
  let ring = corners([...o.pts.slice(best), ...o.pts.slice(0, best), o.pts[best]!]).slice(0, -1);
  if (ring.length >= 6) {
    const m = ring.length;
    const c = circleFrom3(ring[0]!, ring[Math.floor(m / 3)]!, ring[Math.floor((2 * m) / 3)]!);
    if (c && round(ring, 0, m - 1, c, tol, true)) return [{ kind: "circle", c: c.c, r: c.r }];
  }
  // Round a smooth outline (a slot) there is no sharp turn to start from, so the first piece may be the tail of one
  // that began before it. Where that piece ended is a true join: start again from there, and it settles in a round or two.
  let fit = pass([...ring, ring[0]!]);
  let last = fit;
  for (let round = 0; round < 3 && last.out.length > 1; round++) {
    const from = last.firstEnd % ring.length;
    ring = [...ring.slice(from), ...ring.slice(0, from)];
    last = pass([...ring, ring[0]!]);
    if (last.out.length < fit.out.length) fit = last;
  }
  return fit.out;
}

/** The most curves one body's cut may bring in: more than this is a scan's outline, which wants reducing or tracing by hand. */
export const SECTION_LIMIT = 400;

/** The fitted pieces of the cut of a body by the frame's plane, in the sketch's X and Y, and how to say what they are. */
export function sectionFit(mesh: SectionMesh, frame: Frame, tol?: number): { pieces: Fitted[]; outlines: number; what: string } | null {
  return fitOutlines(sectionOutlines(mesh, frame), tol);
}

/** Outlines fitted with lines, arcs and circles, and what they are made of, for a message. Null when there are none. */
export function fitOutlines(outlines: Outline[], tol?: number): { pieces: Fitted[]; outlines: number; what: string } | null {
  if (!outlines.length) return null;
  // Lines are held to a five-thousandth of the cut's size by default (0.01 mm on a 50 mm part): a mesh's flat faces
  // cut dead straight. Round runs get the slack their facets need on top (see `round`).
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const o of outlines) for (const [x, y] of o.pts) [x0, y0, x1, y1] = [Math.min(x0, x), Math.min(y0, y), Math.max(x1, x), Math.max(y1, y)];
  const fit = tol ?? Math.max(1e-3, Math.hypot(x1 - x0, y1 - y0) * 2e-4);
  const pieces = outlines.flatMap((o) => fitOutline(o, fit));
  const count = { line: 0, arc: 0, circle: 0 };
  for (const f of pieces) count[f.kind]++;
  const some = (n: number, one: string) => (n ? [`${n.toLocaleString("en-GB")} ${one}${n === 1 ? "" : "s"}`] : []);
  const parts = [...some(count.line, "line"), ...some(count.arc, "arc"), ...some(count.circle, "circle")];
  const what = parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}` : parts[0]!;
  return { pieces, outlines: outlines.length, what };
}

/**
 * The curves where the frame's plane cuts a body, ready for `projectCurves`: each line as its two ends, each arc and
 * circle as points on it, so they are named by their shape as model edges are. Null when the plane misses the body.
 */
export function sectionCurves(mesh: SectionMesh, frame: Frame, body: string, tol?: number): { curves: ModelCurve[]; outlines: number; said: string } | null {
  const cut = sectionFit(mesh, frame, tol);
  if (!cut) return null;
  const from = { body };
  const curves: ModelCurve[] = [];
  const on = (c: Vec2, r: number, a: number): Vec3 => toWorld(frame, [c[0] + r * Math.cos(a), c[1] + r * Math.sin(a)]);
  for (const f of cut.pieces) {
    if (f.kind === "line") curves.push({ points: [toWorld(frame, f.a), toWorld(frame, f.b)], from });
    else if (f.kind === "circle") curves.push({ points: Array.from({ length: 13 }, (_v, k) => on(f.c, f.r, (k / 12) * 2 * Math.PI)), from });
    else {
      // From a to b the way that passes mid.
      const ang = (q: Vec2) => Math.atan2(q[1] - f.c[1], q[0] - f.c[0]);
      const a0 = ang(f.a);
      const wrap = (v: number) => ((v % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
      const ccw = wrap(ang(f.mid) - a0) <= wrap(ang(f.b) - a0);
      const sweep = ccw ? wrap(ang(f.b) - a0) : -wrap(a0 - ang(f.b));
      const points = Array.from({ length: 9 }, (_v, k) => (k === 0 ? toWorld(frame, f.a) : k === 8 ? toWorld(frame, f.b) : on(f.c, f.r, a0 + (sweep * k) / 8)));
      curves.push({ points, from });
    }
  }
  return { curves, outlines: cut.outlines, said: `Brought in ${cut.what}` };
}
