/**
 * Smooth (#890): bumps and layer lines evened out without the part shrinking. Each corner moves towards the middle of
 * its neighbours and then a little further back out (Taubin's two-step pass), so the fine detail goes and the size
 * stays. Corners on an open edge stay where they are. Pure arithmetic: no DOM, no OpenCascade.
 */

/** In, then out: the pair of steps that smooths without shrinking. */
const IN = 0.5;
const OUT = -0.53;

/** How many passes the strength (1 to 100) is: 1 at the lightest, 10 at the strongest. */
export const passesFor = (strength: number) => Math.max(1, Math.min(10, Math.round(strength / 10)));

/**
 * The triangles (9 numbers each) smoothed by `strength`, 1 to 100. The count and the order of the triangles are kept.
 * `moved` is the furthest any corner went, mm.
 */
export function smooth(t: Float32Array, strength: number): { triangles: Float32Array; moved: number } {
  // Corners in exactly the same place are one corner, so neighbours across triangles pull on each other.
  const at = new Map<string, number>();
  const start: number[] = [];
  const corner = new Uint32Array(t.length / 3);
  for (let i = 0; i < t.length; i += 3) {
    const key = `${t[i]},${t[i + 1]},${t[i + 2]}`;
    let n = at.get(key);
    if (n === undefined) {
      n = start.length / 3;
      at.set(key, n);
      start.push(t[i]!, t[i + 1]!, t[i + 2]!);
    }
    corner[i / 3] = n;
  }
  const count = start.length / 3;
  // Each corner's neighbours, and the edges used by one triangle only: their corners are on an open rim.
  const near: Set<number>[] = Array.from({ length: count }, () => new Set<number>());
  const uses = new Map<number, number>();
  const edge = (a: number, b: number) => (a < b ? a * count + b : b * count + a);
  for (let i = 0; i < corner.length; i += 3) {
    const [a, b, c] = [corner[i]!, corner[i + 1]!, corner[i + 2]!];
    if (a === b || b === c || a === c) continue;
    for (const [p, q] of [
      [a, b],
      [b, c],
      [c, a],
    ] as const) {
      near[p]!.add(q);
      near[q]!.add(p);
      uses.set(edge(p, q), (uses.get(edge(p, q)) ?? 0) + 1);
    }
  }
  const fixed = new Uint8Array(count);
  for (const [e, n] of uses)
    if (n === 1) {
      fixed[Math.floor(e / count)] = 1;
      fixed[e % count] = 1;
    }

  let now = Float64Array.from(start);
  let next = new Float64Array(now.length);
  const step = (by: number) => {
    for (let v = 0; v < count; v++) {
      const k = v * 3;
      const n = near[v]!;
      if (fixed[v] || !n.size) {
        next[k] = now[k]!;
        next[k + 1] = now[k + 1]!;
        next[k + 2] = now[k + 2]!;
        continue;
      }
      let [x, y, z] = [0, 0, 0];
      for (const w of n) {
        x += now[w * 3]!;
        y += now[w * 3 + 1]!;
        z += now[w * 3 + 2]!;
      }
      next[k] = now[k]! + by * (x / n.size - now[k]!);
      next[k + 1] = now[k + 1]! + by * (y / n.size - now[k + 1]!);
      next[k + 2] = now[k + 2]! + by * (z / n.size - now[k + 2]!);
    }
    [now, next] = [next, now];
  };
  for (let i = passesFor(strength); i > 0; i--) {
    step(IN);
    step(OUT);
  }

  let moved = 0;
  for (let v = 0; v < count; v++)
    moved = Math.max(moved, Math.hypot(now[v * 3]! - start[v * 3]!, now[v * 3 + 1]! - start[v * 3 + 1]!, now[v * 3 + 2]! - start[v * 3 + 2]!));
  const out = new Float32Array(t.length);
  for (let i = 0; i < corner.length; i++) out.set(now.subarray(corner[i]! * 3, corner[i]! * 3 + 3), i * 3);
  return { triangles: out, moved };
}
