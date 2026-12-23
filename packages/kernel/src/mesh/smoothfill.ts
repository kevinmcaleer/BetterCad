/**
 * A smooth fill for a hole in a mesh (#864): a patch of triangles about the size of the ones round the hole, bent so
 * it carries on the curve of the mesh it joins. Rings of corners step in from the rim to the middle, then every new
 * corner is moved until the patch is as even as it can be while leaving the rim, and the slope of the mesh across the
 * rim, as they are (a thin-plate fairing: the umbrella of the umbrella brought to zero, after Kobbelt et al. 1998).
 */

/** No patch has more new corners than this; a bigger hole gets a coarser one. */
const PATCH_LIMIT = 20_000;
const ROUNDS = 400;

/**
 * The patch for one rim. `rim` is the hole's corners, in the order the fill runs (against the open edges); `corners`
 * and `tris` are the welded mesh. Returns the patch's triangles as coordinates, or null when no sound patch came of
 * it, so the caller can fall back to a plain fan.
 */
export function smoothFill(rim: number[], corners: ArrayLike<number>, tris: ArrayLike<number>): number[] | null {
  const n = rim.length;
  if (n < 3) return null;
  const P: number[] = [];
  for (const i of rim) P.push(corners[i * 3]!, corners[i * 3 + 1]!, corners[i * 3 + 2]!);
  const mid = [0, 0, 0];
  for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) mid[k] = mid[k]! + P[i * 3 + k]! / n;
  let edge = 0;
  let radius = 0;
  for (let i = 0; i < n; i++) {
    const j = ((i + 1) % n) * 3;
    edge += Math.hypot(P[j]! - P[i * 3]!, P[j + 1]! - P[i * 3 + 1]!, P[j + 2]! - P[i * 3 + 2]!) / n;
    radius += Math.hypot(P[i * 3]! - mid[0]!, P[i * 3 + 1]! - mid[1]!, P[i * 3 + 2]! - mid[2]!) / n;
  }
  if (!(edge > 0) || !(radius > 0)) return null;
  let bands = Math.max(1, Math.round(radius / edge));
  if ((n * bands) / 2 > PATCH_LIMIT) bands = Math.floor((PATCH_LIMIT * 2) / n);
  if (bands < 1) return null;

  // The mesh outside the hole, at each rim corner: it gives the way the surface is heading as it reaches the rim.
  const place = new Map<number, number>();
  rim.forEach((corner, i) => place.set(corner, i));
  const outside: number[][] = Array.from({ length: n }, () => []);
  for (let t = 0; t < tris.length; t += 3)
    for (let k = 0; k < 3; k++) {
      const i = place.get(tris[t + k]!);
      if (i === undefined) continue;
      for (const other of [tris[t + ((k + 1) % 3)]!, tris[t + ((k + 2) % 3)]!]) {
        const o = place.get(other);
        if (o !== undefined && (o === (i + 1) % n || o === (i + n - 1) % n)) continue;
        if (!outside[i]!.includes(other)) outside[i]!.push(other);
      }
    }
  const heading: number[] = [];
  const lift = [0, 0, 0];
  for (let i = 0; i < n; i++) {
    const d = [0, 0, 0];
    for (const o of outside[i]!) for (let k = 0; k < 3; k++) d[k] = d[k]! + (P[i * 3 + k]! - corners[o * 3 + k]!);
    const a = ((i + 1) % n) * 3;
    const z = ((i + n - 1) % n) * 3;
    const along = [P[a]! - P[z]!, P[a + 1]! - P[z + 1]!, P[a + 2]! - P[z + 2]!];
    const al = Math.hypot(along[0]!, along[1]!, along[2]!) || 1;
    const dot = (d[0]! * along[0]! + d[1]! * along[1]! + d[2]! * along[2]!) / al;
    for (let k = 0; k < 3; k++) d[k] = d[k]! - (dot * along[k]!) / al;
    const dl = Math.hypot(d[0]!, d[1]!, d[2]!);
    for (let k = 0; k < 3; k++) {
      heading.push(dl > 1e-12 ? d[k]! / dl : 0);
      lift[k] = lift[k]! + (dl > 1e-12 ? d[k]! / dl : 0) / n;
    }
  }
  // Where the middle would be if each spoke left the rim the way the mesh is heading and met its opposite number.
  const top = mid.map((v, k) => v + (radius / 2) * lift[k]!);
  const ll = Math.hypot(lift[0]!, lift[1]!, lift[2]!);
  const up = ll > 1e-6 ? lift.map((v) => v / ll) : [0, 0, 0];

  // Rings of corners from the rim inwards, each with fewer than the last, then one corner in the middle. Each starts
  // on a curve from the rim to that middle (a Hermite spoke), so the fairing below has little left to do.
  const rings: number[][] = [Array.from({ length: n }, (_v, i) => i)];
  for (let b = 1; b < bands; b++) {
    const t = b / bands;
    const h0 = 2 * t * t * t - 3 * t * t + 1;
    const h1 = t * t * t - 2 * t * t + t;
    const h2 = 3 * t * t - 2 * t * t * t;
    const h3 = t * t * t - t * t;
    const count = Math.max(3, Math.round(n * (1 - t)));
    const ring: number[] = [];
    for (let j = 0; j < count; j++) {
      const s = (j / count) * n;
      const a = Math.floor(s) % n;
      const z = (a + 1) % n;
      const f = s - Math.floor(s);
      const from = [0, 1, 2].map((k) => P[a * 3 + k]! * (1 - f) + P[z * 3 + k]! * f);
      const way = [0, 1, 2].map((k) => heading[a * 3 + k]! * (1 - f) + heading[z * 3 + k]! * f);
      const span = [top[0]! - from[0]!, top[1]! - from[1]!, top[2]! - from[2]!];
      const len = Math.hypot(span[0]!, span[1]!, span[2]!);
      const rise = span[0]! * up[0]! + span[1]! * up[1]! + span[2]! * up[2]!;
      ring.push(P.length / 3);
      for (let k = 0; k < 3; k++) P.push(h0 * from[k]! + h1 * way[k]! * len + h2 * top[k]! + h3 * (span[k]! - rise * up[k]!));
    }
    rings.push(ring);
  }
  const centre = P.length / 3;
  P.push(top[0]!, top[1]!, top[2]!);
  const out: number[] = [];
  for (let b = 0; b + 1 < rings.length; b++) {
    const a = rings[b]!;
    const z = rings[b + 1]!;
    let i = 0;
    let j = 0;
    while (i < a.length || j < z.length) {
      if (j >= z.length || (i < a.length && (i + 1) * z.length <= (j + 1) * a.length)) {
        out.push(a[i]!, a[(i + 1) % a.length]!, z[j % z.length]!);
        i++;
      } else {
        out.push(a[i % a.length]!, z[(j + 1) % z.length]!, z[j]!);
        j++;
      }
    }
  }
  const last = rings[rings.length - 1]!;
  for (let i = 0; i < last.length; i++) out.push(last[i]!, last[(i + 1) % last.length]!, centre);

  // Who each patch corner touches. A rim corner also touches the mesh outside the hole, which is what gives the
  // patch the slope to carry on.
  const count = P.length / 3;
  const near: Set<number>[] = Array.from({ length: count }, () => new Set<number>());
  for (let t = 0; t < out.length; t += 3)
    for (let k = 0; k < 3; k++) {
      const a = out[t + k]!;
      const b = out[t + ((k + 1) % 3)]!;
      near[a]!.add(b);
      near[b]!.add(a);
    }
  const list = near.map((s) => [...s]);
  const valence = list.map((l, i) => l.length + (i < n ? outside[i]!.length : 0));
  const U = new Float64Array(count * 3);
  const weight = new Float64Array(count);
  for (let v = n; v < count; v++) {
    let w = 0;
    for (const j of list[v]!) w += 1 / valence[j]!;
    weight[v] = 1 + w / list[v]!.length;
  }
  const reach = radius * 6;
  for (let round = 0; round < ROUNDS; round++) {
    for (let v = 0; v < count; v++) {
      const sum = [0, 0, 0];
      for (const j of list[v]!) for (let k = 0; k < 3; k++) sum[k] = sum[k]! + P[j * 3 + k]!;
      if (v < n) for (const o of outside[v]!) for (let k = 0; k < 3; k++) sum[k] = sum[k]! + corners[o * 3 + k]!;
      for (let k = 0; k < 3; k++) U[v * 3 + k] = sum[k]! / valence[v]! - P[v * 3 + k]!;
    }
    let moved = 0;
    for (let v = n; v < count; v++) {
      const l = list[v]!;
      for (let k = 0; k < 3; k++) {
        let sum = 0;
        for (const j of l) sum += U[j * 3 + k]!;
        const step = (sum / l.length - U[v * 3 + k]!) / weight[v]!;
        P[v * 3 + k] = P[v * 3 + k]! - step;
        if (Math.abs(step) > moved) moved = Math.abs(step);
      }
    }
    if (!(moved < reach)) return null;
    if (moved < edge * 1e-4) break;
  }
  const made: number[] = [];
  for (const i of out) {
    const x = P[i * 3]!;
    const y = P[i * 3 + 1]!;
    const z = P[i * 3 + 2]!;
    if (!Number.isFinite(x + y + z) || Math.hypot(x - mid[0]!, y - mid[1]!, z - mid[2]!) > reach) return null;
    made.push(x, y, z);
  }
  return made;
}
