/**
 * Remesh (#889): a mesh's triangles rebuilt at one edge length, so long thin triangles become even ones. Edges much
 * longer than the length are split in the middle, much shorter ones are closed up, edges are swapped where that evens
 * out how many meet at a corner, and corners slide along the skin towards the middle of their neighbours. Sharp edges
 * and open rims keep their line: they are split but never closed up, swapped or slid. Pure arithmetic: no DOM, no
 * OpenCascade.
 */

/** Two corners as one number, whichever way round. Good for 67 million corners. */
const BIG = 67108864;
const key = (a: number, b: number) => (a < b ? a * BIG + b : b * BIG + a);
const ends = (k: number): [number, number] => [Math.floor(k / BIG), k % BIG];

/** The most triangles Remesh will make on a sewn body: sewing 100,000 back into a body took over three minutes when measured. */
export const REMESH_LIMIT = 50_000;
/** The most it will make on a mesh held as triangles (#854), which is never sewn: what Remesh itself takes sets this. */
export const REMESH_SKIN_LIMIT = 150_000;

/** How many triangles a mesh would have, near enough, rebuilt at this edge length. */
export function remeshCount(t: Float32Array, length: number): number {
  let area = 0;
  for (let i = 0; i < t.length; i += 9) {
    const [ux, uy, uz] = [t[i + 3]! - t[i]!, t[i + 4]! - t[i + 1]!, t[i + 5]! - t[i + 2]!];
    const [vx, vy, vz] = [t[i + 6]! - t[i]!, t[i + 7]! - t[i + 1]!, t[i + 8]! - t[i + 2]!];
    area += Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2;
  }
  return Math.round(area / ((Math.sqrt(3) / 4) * length * length));
}

/**
 * The triangles (9 numbers each) rebuilt with edges about `length` mm long. Edges where the skin turns by more than
 * `angle` degrees are sharp and keep their line. `sharp` is how many such edges were found.
 */
export function remesh(t: Float32Array, length: number, angle = 30, rounds = 4): { triangles: Float32Array; sharp: number } {
  if (!(length > 0)) return { triangles: t, sharp: 0 };
  const hi = (length * 4) / 3;
  const lo = (length * 4) / 5;
  // Corners in exactly the same place are one corner. P holds positions, T three corners a triangle (-1: taken out).
  const P: number[] = [];
  const T: number[] = [];
  const at = new Map<string, number>();
  for (let i = 0; i < t.length; i += 9) {
    const f: number[] = [];
    for (let j = i; j < i + 9; j += 3) {
      const k = `${t[j]},${t[j + 1]},${t[j + 2]}`;
      let n = at.get(k);
      if (n === undefined) {
        n = P.length / 3;
        at.set(k, n);
        P.push(t[j]!, t[j + 1]!, t[j + 2]!);
      }
      f.push(n);
    }
    if (f[0] !== f[1] && f[1] !== f[2] && f[0] !== f[2]) T.push(f[0]!, f[1]!, f[2]!);
  }

  const dist = (a: number, b: number) => Math.hypot(P[a * 3]! - P[b * 3]!, P[a * 3 + 1]! - P[b * 3 + 1]!, P[a * 3 + 2]! - P[b * 3 + 2]!);
  /** A triangle's normal, as long as twice its area. */
  const cross = (a: number, b: number, c: number): [number, number, number] => {
    const [ux, uy, uz] = [P[b * 3]! - P[a * 3]!, P[b * 3 + 1]! - P[a * 3 + 1]!, P[b * 3 + 2]! - P[a * 3 + 2]!];
    const [vx, vy, vz] = [P[c * 3]! - P[a * 3]!, P[c * 3 + 1]! - P[a * 3 + 1]!, P[c * 3 + 2]! - P[a * 3 + 2]!];
    return [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
  };
  /** How far two normals agree: 1 the same way, 0 square, -1 opposite. -2 when either triangle has no area. */
  const agree = (m: [number, number, number], n: [number, number, number]) => {
    const l = Math.hypot(...m) * Math.hypot(...n);
    return l > 1e-18 ? (m[0] * n[0] + m[1] * n[1] + m[2] * n[2]) / l : -2;
  };
  /** Every edge, with the triangles (by number) that use it. */
  const edges = () => {
    const E = new Map<number, number[]>();
    for (let i = 0; i < T.length; i += 3) {
      if (T[i]! < 0) continue;
      for (let j = 0; j < 3; j++) {
        const k = key(T[i + j]!, T[i + ((j + 1) % 3)]!);
        const list = E.get(k);
        if (list) list.push(i / 3);
        else E.set(k, [i / 3]);
      }
    }
    return E;
  };
  const third = (f: number, a: number, b: number) => {
    for (let j = 0; j < 3; j++) if (T[f * 3 + j] !== a && T[f * 3 + j] !== b) return T[f * 3 + j]!;
    return -1;
  };
  /** Whether triangle f goes round from a to b (and not b to a). */
  const runs = (f: number, a: number, b: number) => {
    for (let j = 0; j < 3; j++) if (T[f * 3 + j] === a) return T[f * 3 + ((j + 1) % 3)] === b;
    return false;
  };

  // Sharp edges: an open rim, an edge three or more triangles share, or a turn of more than the angle.
  const sharp = new Set<number>();
  const turn = Math.cos((angle * Math.PI) / 180);
  for (const [k, fs] of edges()) {
    if (fs.length !== 2) sharp.add(k);
    else {
      const [f, g] = fs as [number, number];
      if (agree(cross(T[f * 3]!, T[f * 3 + 1]!, T[f * 3 + 2]!), cross(T[g * 3]!, T[g * 3 + 1]!, T[g * 3 + 2]!)) < turn) sharp.add(k);
    }
  }
  const found = sharp.size;
  /** Which corners are on a sharp edge. */
  const onSharp = () => {
    const s = new Uint8Array(P.length / 3);
    for (const k of sharp) {
      const [a, b] = ends(k);
      s[a] = 1;
      s[b] = 1;
    }
    return s;
  };

  /** Long edges split in the middle, longest first, until none is left. */
  const split = () => {
    for (let pass = 0; pass < 16; pass++) {
      const long: [number, number, number[]][] = [];
      for (const [k, fs] of edges()) {
        const d = dist(...ends(k));
        if (d > hi) long.push([d, k, fs]);
      }
      if (!long.length) return;
      long.sort((x, y) => y[0] - x[0]);
      const used = new Set<number>();
      for (const [, k, fs] of long) {
        if (fs.some((f) => used.has(f))) continue;
        const [a, b] = ends(k);
        const m = P.length / 3;
        P.push((P[a * 3]! + P[b * 3]!) / 2, (P[a * 3 + 1]! + P[b * 3 + 1]!) / 2, (P[a * 3 + 2]! + P[b * 3 + 2]!) / 2);
        for (const f of fs) {
          // Two triangles where there was one: the same way round, one with a moved to the middle, one with b.
          const g = T.length / 3;
          T.push(T[f * 3]!, T[f * 3 + 1]!, T[f * 3 + 2]!);
          for (let j = 0; j < 3; j++) {
            if (T[f * 3 + j] === b) T[f * 3 + j] = m;
            if (T[g * 3 + j] === a) T[g * 3 + j] = m;
          }
          used.add(f).add(g);
        }
        if (sharp.delete(k)) sharp.add(key(a, m)).add(key(m, b));
      }
    }
  };

  /** Short edges closed up: one end goes onto the other, where that folds nothing over and makes no long edge. */
  const collapse = () => {
    for (let pass = 0; pass < 16; pass++) {
      const E = edges();
      const count = P.length / 3;
      const around: number[][] = Array.from({ length: count }, () => []);
      for (let i = 0; i < T.length; i += 3) if (T[i]! >= 0) for (let j = 0; j < 3; j++) around[T[i + j]!]!.push(i / 3);
      const near = (v: number) => {
        const s = new Set<number>();
        for (const f of around[v]!) for (let j = 0; j < 3; j++) if (T[f * 3 + j] !== v) s.add(T[f * 3 + j]!);
        return s;
      };
      const kept = onSharp();
      const touched = new Uint8Array(count);
      let did = false;
      for (const [k, fs] of E) {
        if (fs.length !== 2 || sharp.has(k)) continue;
        const [a, b] = ends(k);
        if (touched[a] || touched[b] || dist(a, b) >= lo) continue;
        // The end that goes (r) must not be on a sharp edge; the other (s) stays where it is.
        let [r, s] = [a, b];
        if (kept[r]) [r, s] = [b, a];
        if (kept[r]) continue;
        const [nr, ns] = [near(r), near(s)];
        let common = 0;
        for (const v of nr) if (ns.has(v)) common++;
        if (common !== 2) continue;
        let ok = true;
        for (const f of around[r]!) {
          const c = [T[f * 3]!, T[f * 3 + 1]!, T[f * 3 + 2]!] as [number, number, number];
          if (c.includes(s)) continue;
          const moved = c.map((v) => (v === r ? s : v)) as [number, number, number];
          if (agree(cross(...c), cross(...moved)) < 0.5 || moved.some((v) => v !== s && dist(v, s) > hi)) {
            ok = false;
            break;
          }
        }
        if (!ok) continue;
        for (const f of around[r]!) {
          if (T[f * 3] === s || T[f * 3 + 1] === s || T[f * 3 + 2] === s) T[f * 3] = T[f * 3 + 1] = T[f * 3 + 2] = -1;
          else for (let j = 0; j < 3; j++) if (T[f * 3 + j] === r) T[f * 3 + j] = s;
        }
        touched[r] = touched[s] = 1;
        for (const v of nr) touched[v] = 1;
        for (const v of ns) touched[v] = 1;
        did = true;
      }
      if (!did) return;
    }
  };

  /** Edges swapped for the other diagonal where that brings corners nearer six edges each (four on a sharp edge). */
  const flip = () => {
    const E = edges();
    const kept = onSharp();
    const meet = new Int32Array(P.length / 3);
    for (const k of E.keys()) {
      const [a, b] = ends(k);
      meet[a]!++;
      meet[b]!++;
    }
    const off = (v: number, by: number) => Math.abs(meet[v]! + by - (kept[v] ? 4 : 6));
    const used = new Set<number>();
    for (const [k, fs] of E) {
      if (fs.length !== 2 || sharp.has(k)) continue;
      const [f, g] = fs as [number, number];
      if (used.has(f) || used.has(g)) continue;
      let [a, b] = ends(k);
      if (!runs(f, a, b)) [a, b] = [b, a];
      if (!runs(f, a, b) || !runs(g, b, a)) continue;
      const [c, d] = [third(f, a, b), third(g, a, b)];
      if (c < 0 || d < 0 || c === d || E.has(key(c, d)) || dist(c, d) > hi) continue;
      if (off(a, -1) + off(b, -1) + off(c, 1) + off(d, 1) >= off(a, 0) + off(b, 0) + off(c, 0) + off(d, 0)) continue;
      // The new pair must face the way the old pair did, or the swap would dent the skin.
      const [nf, ng] = [cross(a, b, c), cross(b, a, d)];
      const [n1, n2] = [cross(a, d, c), cross(d, b, c)];
      if (Math.min(agree(n1, nf), agree(n1, ng), agree(n2, nf), agree(n2, ng)) < 0.9) continue;
      T[f * 3] = a;
      T[f * 3 + 1] = d;
      T[f * 3 + 2] = c;
      T[g * 3] = d;
      T[g * 3 + 1] = b;
      T[g * 3 + 2] = c;
      meet[a]!--;
      meet[b]!--;
      meet[c]!++;
      meet[d]!++;
      used.add(f).add(g);
      E.set(key(c, d), [f, g]);
    }
  };

  /** Corners off the sharp edges slid halfway to the middle of their neighbours, along the skin and not off it. */
  const relax = () => {
    const count = P.length / 3;
    const kept = onSharp();
    const N = new Float64Array(count * 3);
    const sum = new Float64Array(count * 3);
    const n = new Uint32Array(count);
    for (let i = 0; i < T.length; i += 3) {
      if (T[i]! < 0) continue;
      const m = cross(T[i]!, T[i + 1]!, T[i + 2]!);
      for (let j = 0; j < 3; j++) for (let x = 0; x < 3; x++) N[T[i + j]! * 3 + x]! += m[x]!;
    }
    for (const k of edges().keys()) {
      const [a, b] = ends(k);
      for (let x = 0; x < 3; x++) {
        sum[a * 3 + x]! += P[b * 3 + x]!;
        sum[b * 3 + x]! += P[a * 3 + x]!;
      }
      n[a]!++;
      n[b]!++;
    }
    const old = P.slice();
    for (let v = 0; v < count; v++) {
      if (kept[v] || !n[v]) continue;
      const l = Math.hypot(N[v * 3]!, N[v * 3 + 1]!, N[v * 3 + 2]!);
      if (l < 1e-12) continue;
      const d = [0, 1, 2].map((x) => sum[v * 3 + x]! / n[v]! - old[v * 3 + x]!);
      const along = (d[0]! * N[v * 3]! + d[1]! * N[v * 3 + 1]! + d[2]! * N[v * 3 + 2]!) / l;
      for (let x = 0; x < 3; x++) P[v * 3 + x] = old[v * 3 + x]! + 0.5 * (d[x]! - (along * N[v * 3 + x]!) / l);
    }
    // A triangle a slide turned over, or flattened to nothing: its corners go back.
    const was = (a: number, b: number, c: number): [number, number, number] => {
      const [ux, uy, uz] = [old[b * 3]! - old[a * 3]!, old[b * 3 + 1]! - old[a * 3 + 1]!, old[b * 3 + 2]! - old[a * 3 + 2]!];
      const [vx, vy, vz] = [old[c * 3]! - old[a * 3]!, old[c * 3 + 1]! - old[a * 3 + 1]!, old[c * 3 + 2]! - old[a * 3 + 2]!];
      return [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
    };
    for (let i = 0; i < T.length; i += 3) {
      if (T[i]! < 0) continue;
      const c = [T[i]!, T[i + 1]!, T[i + 2]!] as [number, number, number];
      if (agree(cross(...c), was(...c)) < 0.5) for (const v of c) for (let x = 0; x < 3; x++) P[v * 3 + x] = old[v * 3 + x]!;
    }
  };

  for (let round = 0; round < rounds; round++) {
    split();
    collapse();
    flip();
    relax();
  }
  // Sliding can stretch an edge past the limit: a last split so none is left long.
  split();

  const out: number[] = [];
  for (let i = 0; i < T.length; i += 3) {
    if (T[i]! < 0) continue;
    for (let j = 0; j < 3; j++) out.push(P[T[i + j]! * 3]!, P[T[i + j]! * 3 + 1]!, P[T[i + j]! * 3 + 2]!);
  }
  return { triangles: Float32Array.from(out), sharp: found };
}
