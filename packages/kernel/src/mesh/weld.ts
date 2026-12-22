/**
 * Weld (#865): corners within a distance of each other made one corner, so seams that almost meet do meet and the
 * mesh sews shut. Triangles that end up with two corners in one place have no area and are left out. No corner moves
 * further than the distance. Pure arithmetic: no DOM, no OpenCascade.
 */
export function weld(t: Float32Array, distance: number): { triangles: Float32Array; moved: number; dropped: number } {
  if (!(distance > 0)) return { triangles: t, moved: 0, dropped: 0 };
  // The first corner met in a place stands for every later one within the distance of it. A grid of cells the
  // distance across means only the 27 cells round a corner need looking in.
  const cells = new Map<string, number[]>();
  const kept: number[] = [];
  const cell = (v: number) => Math.floor(v / distance);
  const find = (x: number, y: number, z: number): number => {
    const [cx, cy, cz] = [cell(x), cell(y), cell(z)];
    let best = -1;
    let near = distance;
    for (let i = cx - 1; i <= cx + 1; i++)
      for (let j = cy - 1; j <= cy + 1; j++)
        for (let k = cz - 1; k <= cz + 1; k++)
          for (const n of cells.get(`${i},${j},${k}`) ?? []) {
            const d = Math.hypot(kept[n * 3]! - x, kept[n * 3 + 1]! - y, kept[n * 3 + 2]! - z);
            if (d <= near) {
              near = d;
              best = n;
            }
          }
    if (best >= 0) return best;
    const n = kept.length / 3;
    kept.push(x, y, z);
    const key = `${cx},${cy},${cz}`;
    const list = cells.get(key);
    if (list) list.push(n);
    else cells.set(key, [n]);
    return n;
  };

  const out: number[] = [];
  let moved = 0;
  let dropped = 0;
  for (let i = 0; i < t.length; i += 9) {
    const c = [0, 3, 6].map((o) => find(t[i + o]!, t[i + o + 1]!, t[i + o + 2]!));
    for (const [o, n] of [0, 3, 6].map((o, j) => [o, c[j]!] as const))
      if (kept[n * 3] !== t[i + o] || kept[n * 3 + 1] !== t[i + o + 1] || kept[n * 3 + 2] !== t[i + o + 2]) moved++;
    if (c[0] === c[1] || c[1] === c[2] || c[0] === c[2]) {
      dropped++;
      continue;
    }
    for (const n of c) out.push(kept[n * 3]!, kept[n * 3 + 1]!, kept[n * 3 + 2]!);
  }
  return { triangles: Float32Array.from(out), moved, dropped };
}
