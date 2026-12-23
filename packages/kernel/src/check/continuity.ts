/**
 * Edge continuity (#905): how the two faces at each edge of a body meet. Open (a face on one side only), touching (the
 * faces meet at an angle), tangent (they meet smoothly but curve differently) or curvature (the curve carries across).
 * Read from the drawn mesh: the normals of the two faces at the points along the edge, and how each face curves across
 * it. Pure maths, loaded with the tool.
 */
import type { BodyMesh } from "../mesh";
import { triangleShapes } from "./curvature";

export type EdgeRating = "open" | "touching" | "tangent" | "curvature";

export interface EdgeContinuity {
  /** The edge's number in the body. */
  edge: number;
  rating: EdgeRating;
  /** The largest angle between the two faces' normals along the edge, degrees. */
  angle: number;
  /** The largest difference in curvature across the edge, as a share of the tighter side (0 to 1). */
  jump: number;
  /** The edge's length, mm. */
  length: number;
}

export interface ContinuityResult {
  edges: EdgeContinuity[];
  counts: Record<EdgeRating, number>;
}

export interface ContinuityLimits {
  /** Faces that turn no more than this where they meet are tangent, degrees. */
  angle: number;
  /** Curvatures that differ by no more than this share match. */
  curvature: number;
}

type V3 = [number, number, number];

/**
 * Rates every edge of a body with faces and edges of its own (a modelled body). Returns null for a mesh that does not
 * say which edges bound which faces.
 */
export function continuity(m: BodyMesh, limits: ContinuityLimits = { angle: 1, curvature: 0.15 }): ContinuityResult | null {
  if (!m.faceEdgeList || !m.faceEdgeStart) return null;
  const faces = m.faceTris.length - 1;
  const edges = m.edgeSegs.length - 1;
  const key = (x: number, y: number, z: number) => `${Math.round(x * 1e4)},${Math.round(y * 1e4)},${Math.round(z * 1e4)}`;
  // Which faces each edge bounds.
  const facesOf: number[][] = Array.from({ length: edges }, () => []);
  for (let f = 0; f < faces; f++)
    for (let i: number = m.faceEdgeStart[f]!; i < m.faceEdgeStart[f + 1]!; i++) {
      const e = m.faceEdgeList[i]!;
      if (e < edges && !facesOf[e]!.includes(f)) facesOf[e]!.push(f);
    }
  // Each face's vertices by where they are, and the triangles round each vertex.
  const at: Map<string, number[]>[] = [];
  for (let f = 0; f < faces; f++) {
    const map = new Map<string, number[]>();
    for (let v = m.faceVerts[f]!; v < m.faceVerts[f + 1]!; v++) {
      const k = key(m.positions[v * 3]!, m.positions[v * 3 + 1]!, m.positions[v * 3 + 2]!);
      const list = map.get(k);
      if (list) list.push(v);
      else map.set(k, [v]);
    }
    at.push(map);
  }
  const round = new Map<number, number[]>();
  for (let c = 0; c < m.indices.length; c++) {
    const v = m.indices[c]!;
    const list = round.get(v);
    if (list) list.push((c / 3) | 0);
    else round.set(v, [(c / 3) | 0]);
  }
  const shapes = triangleShapes(m);
  const normal = (v: number): V3 => [m.normals[v * 3]!, m.normals[v * 3 + 1]!, m.normals[v * 3 + 2]!];
  /** How the skin curves at vertex v in direction d: the mean over the triangles round it. */
  const across = (v: number, d: V3): number => {
    let sum = 0;
    let n = 0;
    for (const t of round.get(v) ?? []) {
      if (!shapes.ok[t]) continue;
      const du = d[0] * shapes.axes[t * 6]! + d[1] * shapes.axes[t * 6 + 1]! + d[2] * shapes.axes[t * 6 + 2]!;
      const dv = d[0] * shapes.axes[t * 6 + 3]! + d[1] * shapes.axes[t * 6 + 4]! + d[2] * shapes.axes[t * 6 + 5]!;
      const l = du * du + dv * dv;
      if (!(l > 1e-9)) continue;
      sum += (shapes.efg[t * 3]! * du * du + 2 * shapes.efg[t * 3 + 1]! * du * dv + shapes.efg[t * 3 + 2]! * dv * dv) / l;
      n++;
    }
    return n ? sum / n : 0;
  };

  const out: EdgeContinuity[] = [];
  const counts: Record<EdgeRating, number> = { open: 0, touching: 0, tangent: 0, curvature: 0 };
  for (let e = 0; e < edges; e++) {
    const from = m.edgeSegs[e]!;
    const to = m.edgeSegs[e + 1]!;
    let length = 0;
    let angle = 0;
    let jump = 0;
    let met = 0;
    let lone = 0;
    for (let s = from; s < to; s++) {
      const p = s * 6;
      const a: V3 = [m.edgePositions[p]!, m.edgePositions[p + 1]!, m.edgePositions[p + 2]!];
      const b: V3 = [m.edgePositions[p + 3]!, m.edgePositions[p + 4]!, m.edgePositions[p + 5]!];
      const along: V3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
      const len = Math.hypot(along[0], along[1], along[2]);
      if (!(len > 1e-9)) continue;
      length += len;
      const tangent: V3 = [along[0] / len, along[1] / len, along[2] / len];
      for (const q of s === from ? [a, b] : [b]) {
        // The skin's two sides at this point: a vertex of each face, or the two sides of one face's seam.
        const k = key(q[0], q[1], q[2]);
        const sides: number[] = [];
        for (const f of facesOf[e]!) for (const v of at[f]!.get(k) ?? []) sides.push(v);
        if (sides.length < 2) {
          if (sides.length === 1 && facesOf[e]!.length === 1) lone++;
          continue;
        }
        const [v1, v2] = [sides[0]!, sides[1]!];
        const n1 = normal(v1);
        const n2 = normal(v2);
        const turn = (Math.acos(Math.max(-1, Math.min(1, n1[0] * n2[0] + n1[1] * n2[1] + n1[2] * n2[2]))) * 180) / Math.PI;
        if (turn > angle) angle = turn;
        // Across the edge, in the skin: square to the edge and to the normal.
        const d: V3 = [n1[1] * tangent[2] - n1[2] * tangent[1], n1[2] * tangent[0] - n1[0] * tangent[2], n1[0] * tangent[1] - n1[1] * tangent[0]];
        const k1 = across(v1, d);
        const k2 = across(v2, d);
        const big = Math.max(Math.abs(k1), Math.abs(k2));
        // Under a 10 m radius both sides are flat as far as anyone can tell.
        if (big > 1e-4) jump = Math.max(jump, Math.abs(k1 - k2) / big);
        met++;
      }
    }
    if (!(length > 0)) continue;
    const rating: EdgeRating = !met ? (lone ? "open" : "touching") : angle > limits.angle ? "touching" : jump > limits.curvature ? "tangent" : "curvature";
    if (!met && !lone) continue;
    out.push({ edge: e, rating, angle, jump, length });
    counts[rating]++;
  }
  return { edges: out, counts };
}
