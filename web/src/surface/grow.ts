import type { BodyMesh } from "@bettercad/kernel";

/**
 * Grow a pick on a mesh (#857): the faces picked, and every face reached from them across a join that turns by no
 * more than `angle` degrees. One click on a rounded boss takes the whole boss, and stops at the crease round it.
 */
export function growFaces(mesh: BodyMesh, seeds: number[], angle: number): number[] {
  const faces = mesh.faceTris.length - 1;
  const { positions: p, indices } = mesh;
  // Corners that sit in the same place are one corner, whichever face drew them.
  const ids = new Map<string, number>();
  const corner = new Uint32Array(p.length / 3);
  for (let v = 0; v < corner.length; v++) {
    const key = `${Math.round(p[v * 3]! * 1e4)},${Math.round(p[v * 3 + 1]! * 1e4)},${Math.round(p[v * 3 + 2]! * 1e4)}`;
    let id = ids.get(key);
    if (id === undefined) ids.set(key, (id = ids.size));
    corner[v] = id;
  }
  // Each face's normal, weighted by area, and the faces that share an edge with it.
  const normal = new Float64Array(faces * 3);
  const across = new Map<number, number>();
  const beside: number[][] = Array.from({ length: faces }, () => []);
  const count = ids.size;
  for (let f = 0; f < faces; f++)
    for (let t = mesh.faceTris[f]!; t < mesh.faceTris[f + 1]!; t++) {
      const [a, b, c] = [indices[t * 3]!, indices[t * 3 + 1]!, indices[t * 3 + 2]!];
      const u = [p[b * 3]! - p[a * 3]!, p[b * 3 + 1]! - p[a * 3 + 1]!, p[b * 3 + 2]! - p[a * 3 + 2]!];
      const w = [p[c * 3]! - p[a * 3]!, p[c * 3 + 1]! - p[a * 3 + 1]!, p[c * 3 + 2]! - p[a * 3 + 2]!];
      normal[f * 3] = normal[f * 3]! + u[1]! * w[2]! - u[2]! * w[1]!;
      normal[f * 3 + 1] = normal[f * 3 + 1]! + u[2]! * w[0]! - u[0]! * w[2]!;
      normal[f * 3 + 2] = normal[f * 3 + 2]! + u[0]! * w[1]! - u[1]! * w[0]!;
      for (const [i, j] of [
        [corner[a]!, corner[b]!],
        [corner[b]!, corner[c]!],
        [corner[c]!, corner[a]!],
      ] as const) {
        const key = i < j ? i * count + j : j * count + i;
        const other = across.get(key);
        if (other === undefined) across.set(key, f);
        else if (other !== f) {
          beside[f]!.push(other);
          beside[other]!.push(f);
        }
      }
    }
  for (let f = 0; f < faces; f++) {
    const l = Math.hypot(normal[f * 3]!, normal[f * 3 + 1]!, normal[f * 3 + 2]!) || 1;
    for (let k = 0; k < 3; k++) normal[f * 3 + k] = normal[f * 3 + k]! / l;
  }
  const least = Math.cos((Math.min(180, Math.max(0, angle)) * Math.PI) / 180) - 1e-9;
  const taken = new Uint8Array(faces);
  const out: number[] = [];
  const todo: number[] = [];
  for (const s of seeds)
    if (s >= 0 && s < faces && !taken[s]) {
      taken[s] = 1;
      out.push(s);
      todo.push(s);
    }
  while (todo.length) {
    const f = todo.pop()!;
    for (const g of beside[f]!) {
      if (taken[g]) continue;
      const dot = normal[f * 3]! * normal[g * 3]! + normal[f * 3 + 1]! * normal[g * 3 + 1]! + normal[f * 3 + 2]! * normal[g * 3 + 2]!;
      if (dot < least) continue;
      taken[g] = 1;
      out.push(g);
      todo.push(g);
    }
  }
  return out;
}
