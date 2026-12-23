/**
 * Curvature map (#902): how tightly a body's skin curves, and which parts of it curve tighter than a radius: the
 * smallest cutter or nozzle that can follow it. Worked out from the drawn mesh, since the shipped OpenCascade build has
 * no surface properties class: each triangle's corner normals say how the skin turns across it. Pure maths, so it runs
 * on the main thread, loaded with the tool.
 */
import { group, tri, type CheckMesh, type CheckResult } from "../print/checks";

/** Which curvature to read: the tightest of the two principal ones, their mean, or the Gaussian (as a radius too). */
export type CurvatureKind = "largest" | "mean" | "gaussian";

export interface CurvatureMesh extends CheckMesh {
  /** A normal per vertex, as drawn. Left out, or all flat (an imported mesh), the normals are worked out here. */
  normals?: Float32Array;
}

export interface CurvatureResult extends CheckResult {
  /** The whole skin's area, mm². */
  whole: number;
  /** The tightest radius found, mm; Infinity when nothing curves. */
  tightest: number;
}

type V3 = [number, number, number];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: V3): V3 => {
  const l = Math.hypot(a[0], a[1], a[2]);
  return l ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 0];
};

/** Two faces that turn more than this where they meet make an edge, not a curve. */
const CREASE = Math.cos((30 * Math.PI) / 180);

/** True when the mesh carries normals that vary across at least one triangle: a drawn body, not flat facets. */
function smooth(m: CurvatureMesh): boolean {
  const n = m.normals;
  if (!n || n.length !== m.positions.length) return false;
  for (let t = 0; t < m.indices.length / 3; t++) {
    const a = m.indices[t * 3]! * 3;
    for (let k = 1; k < 3; k++) {
      const b = m.indices[t * 3 + k]! * 3;
      if (Math.abs(n[a]! - n[b]!) + Math.abs(n[a + 1]! - n[b + 1]!) + Math.abs(n[a + 2]! - n[b + 2]!) > 1e-4) return true;
    }
  }
  return false;
}

/**
 * A normal for each corner of each triangle (three per triangle), for a mesh of flat facets: the area-weighted mean of
 * the facets round that corner which turn less than 30° from its own, so an edge stays an edge.
 */
function cornerNormals(m: CurvatureMesh, flat: { n: V3; area: number }[]): Float32Array {
  const tris = m.indices.length / 3;
  const round = new Map<string, number[]>();
  const key = (i: number) =>
    `${Math.round(m.positions[i * 3]! * 1e4)},${Math.round(m.positions[i * 3 + 1]! * 1e4)},${Math.round(m.positions[i * 3 + 2]! * 1e4)}`;
  const keys: string[] = new Array(tris * 3);
  for (let c = 0; c < tris * 3; c++) {
    const k = (keys[c] = key(m.indices[c]!));
    const list = round.get(k);
    if (list) list.push((c / 3) | 0);
    else round.set(k, [(c / 3) | 0]);
  }
  const out = new Float32Array(tris * 9);
  for (let c = 0; c < tris * 3; c++) {
    const own = flat[(c / 3) | 0]!;
    let x = 0;
    let y = 0;
    let z = 0;
    for (const s of round.get(keys[c]!)!) {
      const f = flat[s]!;
      if (dot(f.n, own.n) < CREASE) continue;
      x += f.n[0] * f.area;
      y += f.n[1] * f.area;
      z += f.n[2] * f.area;
    }
    const n = unit([x, y, z]);
    out.set(n, c * 3);
  }
  return out;
}

/** How each triangle of a mesh curves: its own plane's two axes and the shape operator [[e, f], [f, g]] in them. */
export interface TriangleShapes {
  /** 1 where the triangle has a shape (it is not a sliver). */
  ok: Uint8Array;
  /** Three numbers a triangle: e, f, g, in 1/mm. */
  efg: Float64Array;
  /** Six numbers a triangle: the plane's two unit axes. */
  axes: Float64Array;
  /** Each triangle's area, mm². */
  area: Float64Array;
  /** The normal used at corner k of triangle t. */
  normal(t: number, k: number): V3;
}

/**
 * Fits one shape operator to each triangle from how the normal changes along its three edges, by least squares
 * (Rusinkiewicz 2004).
 */
export function triangleShapes(m: CurvatureMesh): TriangleShapes {
  const tris = m.indices.length / 3;
  const flat = Array.from({ length: tris }, (_v, t) => tri(m, t));
  const given = smooth(m) ? m.normals! : null;
  const worked = given ? null : cornerNormals(m, flat);
  const normal = (t: number, k: number): V3 => {
    if (given) {
      const i = m.indices[t * 3 + k]! * 3;
      return unit([given[i]!, given[i + 1]!, given[i + 2]!]);
    }
    const i = (t * 3 + k) * 3;
    return [worked![i]!, worked![i + 1]!, worked![i + 2]!];
  };
  const ok = new Uint8Array(tris);
  const efg = new Float64Array(tris * 3);
  const axes = new Float64Array(tris * 6);
  const areas = new Float64Array(tris);
  for (let t = 0; t < tris; t++) {
    const { a, b, c, n, area } = flat[t]!;
    areas[t] = area;
    if (!(area > 1e-9)) continue;
    const u = unit(sub(b, a));
    const v = cross(n, u);
    const p = [a, b, c];
    const nn = [normal(t, 0), normal(t, 1), normal(t, 2)];
    // Normal equations for x = (e, f, g).
    let a00 = 0;
    let a01 = 0;
    let a11 = 0;
    let a12 = 0;
    let a22 = 0;
    let b0 = 0;
    let b1 = 0;
    let b2 = 0;
    for (let k = 0; k < 3; k++) {
      const edge = sub(p[(k + 1) % 3]!, p[k]!);
      const turn = sub(nn[(k + 1) % 3]!, nn[k]!);
      const eu = dot(edge, u);
      const ev = dot(edge, v);
      const du = dot(turn, u);
      const dv = dot(turn, v);
      a00 += eu * eu;
      a01 += eu * ev;
      a11 += eu * eu + ev * ev;
      a12 += eu * ev;
      a22 += ev * ev;
      b0 += eu * du;
      b1 += ev * du + eu * dv;
      b2 += ev * dv;
    }
    // Solve the symmetric system [[a00, a01, 0], [a01, a11, a12], [0, a12, a22]] x = b.
    const det = a00 * (a11 * a22 - a12 * a12) - a01 * (a01 * a22);
    if (!(Math.abs(det) > 1e-18)) continue;
    efg[t * 3] = (b0 * (a11 * a22 - a12 * a12) - a01 * (b1 * a22 - a12 * b2)) / det;
    efg[t * 3 + 1] = (a00 * (b1 * a22 - a12 * b2) - b0 * (a01 * a22)) / det;
    efg[t * 3 + 2] = (a00 * (a11 * b2 - a12 * b1) - a01 * (a01 * b2) + b0 * (a01 * a12)) / det;
    axes.set([...u, ...v], t * 6);
    ok[t] = 1;
  }
  return { ok, efg, axes, area: areas, normal };
}

/**
 * The curvature of every triangle against a radius. A vertex is tinted by how tight the skin is there: anything tighter
 * than `radius` mm is flagged (0.45 to 1), anything gentler fades towards nothing. `kind` picks which curvature: the
 * tighter principal one, the mean of the two, or the Gaussian, read as the radius of the ball that matches it.
 */
export function curvature(m: CurvatureMesh, radius = 2, kind: CurvatureKind = "largest"): CurvatureResult {
  const values = new Float32Array(m.positions.length / 3);
  const tris = m.indices.length / 3;
  if (!(radius > 0)) return { values, areas: [], area: 0, whole: 0, tightest: Infinity };
  const shapes = triangleShapes(m);
  const flagged: number[] = [];
  let total = 0;
  let whole = 0;
  let most = 0;
  for (let t = 0; t < tris; t++) {
    const area = shapes.area[t]!;
    if (!(area > 1e-9)) continue;
    whole += area;
    if (!shapes.ok[t]) continue;
    const e = shapes.efg[t * 3]!;
    const f = shapes.efg[t * 3 + 1]!;
    const g = shapes.efg[t * 3 + 2]!;
    const mean = (e + g) / 2;
    const gauss = e * g - f * f;
    const spread = Math.sqrt(Math.max(0, mean * mean - gauss));
    const k = kind === "mean" ? Math.abs(mean) : kind === "gaussian" ? Math.sqrt(Math.abs(gauss)) : Math.max(Math.abs(mean + spread), Math.abs(mean - spread));
    if (!(k > 1e-6)) continue;
    if (k > most) most = k;
    const tight = k * radius;
    const over = tight > 1 + 1e-6;
    const value = over ? 0.45 + 0.55 * Math.min(1, tight - 1) : 0.3 * tight;
    for (let c2 = 0; c2 < 3; c2++) {
      const i = m.indices[t * 3 + c2]!;
      values[i] = Math.max(values[i]!, value);
    }
    if (over) {
      flagged.push(t);
      total += area;
    }
  }
  return { values, areas: group(m, flagged), area: total, whole, tightest: most > 0 ? 1 / most : Infinity };
}
