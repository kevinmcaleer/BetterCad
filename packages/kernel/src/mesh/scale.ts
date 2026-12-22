/**
 * Scale (#894, #160): a mesh made bigger or smaller by one factor in every direction. STL has no units, so a part
 * drawn in inches arrives 25.4 times too small. It grows about the middle of its base, so it stays standing where it
 * was. Pure arithmetic: no DOM, no OpenCascade.
 */
export function scale(t: Float32Array, factor: number): { triangles: Float32Array; about: [number, number, number] } {
  if (!(factor > 0) || factor === 1 || !t.length) return { triangles: t, about: [0, 0, 0] };
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < t.length; i++) {
    const k = i % 3;
    if (t[i]! < lo[k]!) lo[k] = t[i]!;
    if (t[i]! > hi[k]!) hi[k] = t[i]!;
  }
  const about: [number, number, number] = [(lo[0]! + hi[0]!) / 2, (lo[1]! + hi[1]!) / 2, lo[2]!];
  const out = new Float32Array(t.length);
  for (let i = 0; i < t.length; i++) out[i] = about[i % 3]! + (t[i]! - about[i % 3]!) * factor;
  return { triangles: out, about };
}
