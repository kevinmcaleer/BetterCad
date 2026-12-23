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
 * Splits an outline into the fewest lines and arcs that stay within `tol` mm of its points: from each start, the
 * longest line or arc that fits, then on from where that ended. A closed outline that is all one circle is a circle.
 */
export function fitOutline(o: Outline, tol: number): Fitted[] {
  let pts = o.pts;
  const n = pts.length;
  if (o.closed && n >= 6) {
    const c = circleFrom3(pts[0]!, pts[Math.floor(n / 3)]!, pts[Math.floor((2 * n) / 3)]!);
    if (c && pts.every((q) => Math.abs(dist(q, c.c) - c.r) <= tol)) return [{ kind: "circle", c: c.c, r: c.r }];
  }
  if (o.closed) {
    // Start at the sharpest corner, so no line or arc is cut in two by where the outline happened to begin.
    let best = 0;
    let sharpest = -1;
    for (let i = 0; i < n; i++) {
      const a = pts[(i + n - 1) % n]!;
      const b = pts[i]!;
      const c = pts[(i + 1) % n]!;
      const turn = Math.abs(
        Math.atan2((b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]), (b[0] - a[0]) * (c[0] - b[0]) + (b[1] - a[1]) * (c[1] - b[1])),
      );
      if (turn > sharpest + 1e-9) [sharpest, best] = [turn, i];
    }
    pts = [...pts.slice(best), ...pts.slice(0, best), pts[best]!];
  }
  const pass = (pts: Vec2[]): { out: Fitted[]; firstEnd: number } => {
    const out: Fitted[] = [];
    let i = 0;
    let firstEnd = 0;
    while (i < pts.length - 1) {
      // The longest line from i.
      let line = i + 1;
      while (line + 1 < pts.length) {
        let ok = true;
        for (let k = i + 1; k <= line && ok; k++) ok = offLine(pts[k]!, pts[i]!, pts[line + 1]!) <= tol;
        if (!ok) break;
        line++;
      }
      // The longest arc from i: at least four points, through the first, the middle and the last, turning less than a full circle.
      let arc = -1;
      let found: { c: Vec2; r: number } | null = null;
      for (let end = Math.max(i + 3, line + 1); end < pts.length; end++) {
        const c = circleFrom3(pts[i]!, pts[(i + end) >> 1]!, pts[end]!);
        if (!c || c.r > 1e5) break;
        let ok = dist(pts[i]!, pts[end]!) > tol;
        for (let k = i + 1; k < end && ok; k++) ok = Math.abs(dist(pts[k]!, c.c) - c.r) <= tol;
        if (!ok) break;
        arc = end;
        found = c;
      }
      if (found && arc > line) {
        out.push({ kind: "arc", a: pts[i]!, mid: pts[(i + arc) >> 1]!, b: pts[arc]!, c: found.c, r: found.r });
        if (!firstEnd) firstEnd = arc;
        i = arc;
      } else {
        out.push({ kind: "line", a: pts[i]!, b: pts[line]! });
        if (!firstEnd) firstEnd = line;
        i = line;
      }
    }
    return { out, firstEnd };
  };
  const first = pass(pts);
  // Round a smooth closed outline (a slot) there is no corner to start from, so the first piece may be the tail of
  // one that began before it. Where that piece ended is a true join: start again from there.
  if (!o.closed || first.out.length < 2) return first.out;
  let ring = pts.slice(0, -1);
  let best = first;
  let last = first;
  // Each new start is the end of a whole piece, so it settles in a round or two.
  for (let round = 0; round < 3; round++) {
    const from = last.firstEnd % ring.length;
    ring = [...ring.slice(from), ...ring.slice(0, from)];
    last = pass([...ring, ring[0]!]);
    if (last.out.length < best.out.length) best = last;
  }
  return best.out;
}

/** The most curves one body's cut may bring in: more than this is a scan's outline, which wants reducing or tracing by hand. */
export const SECTION_LIMIT = 400;

/**
 * The curves where the frame's plane cuts a body, ready for `projectCurves`: each line as its two ends, each arc and
 * circle as points on it, so they are named by their shape as model edges are. Null when the plane misses the body.
 */
export function sectionCurves(mesh: SectionMesh, frame: Frame, body: string, tol?: number): { curves: ModelCurve[]; outlines: number; said: string } | null {
  const outlines = sectionOutlines(mesh, frame);
  if (!outlines.length) return null;
  // Within a four-hundredth of the cut's size by default (0.1 mm on a 40 mm part), which is about how far a mesh's
  // facets sit from the round shape they stand for, and never tighter than 0.02 mm.
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const o of outlines) for (const [x, y] of o.pts) [x0, y0, x1, y1] = [Math.min(x0, x), Math.min(y0, y), Math.max(x1, x), Math.max(y1, y)];
  const fit = tol ?? Math.max(0.02, Math.hypot(x1 - x0, y1 - y0) * 2.5e-3);
  const from = { body };
  const curves: ModelCurve[] = [];
  const count = { line: 0, arc: 0, circle: 0 };
  const on = (c: Vec2, r: number, a: number): Vec3 => toWorld(frame, [c[0] + r * Math.cos(a), c[1] + r * Math.sin(a)]);
  for (const o of outlines)
    for (const f of fitOutline(o, fit)) {
      count[f.kind]++;
      if (f.kind === "line") curves.push({ points: [toWorld(frame, f.a), toWorld(frame, f.b)], from });
      else if (f.kind === "circle") curves.push({ points: Array.from({ length: 13 }, (_v, k) => on(f.c, f.r, (k / 12) * 2 * Math.PI)), from });
      else {
        // From a to b the way that passes mid.
        const ang = (q: Vec2) => Math.atan2(q[1] - f.c[1], q[0] - f.c[0]);
        const a0 = ang(f.a);
        const wrap = (v: number) => ((v % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
        const ccw = wrap(ang(f.mid) - a0) <= wrap(ang(f.b) - a0);
        const sweep = ccw ? wrap(ang(f.b) - a0) : -wrap(a0 - ang(f.b));
        const points = Array.from({ length: 9 }, (_v, k) =>
          k === 0 ? toWorld(frame, f.a) : k === 8 ? toWorld(frame, f.b) : on(f.c, f.r, a0 + (sweep * k) / 8),
        );
        curves.push({ points, from });
      }
    }
  const some = (n: number, one: string) => (n ? [`${n.toLocaleString("en-GB")} ${one}${n === 1 ? "" : "s"}`] : []);
  const parts = [...some(count.line, "line"), ...some(count.arc, "arc"), ...some(count.circle, "circle")];
  const said = `Brought in ${parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}` : parts[0]}`;
  return { curves, outlines: outlines.length, said };
}
