import { KernelError } from "../errors";

/** A mesh with shared corners: x, y, z a corner, and three corner numbers a triangle. */
export interface CornerMesh {
  positions: Float32Array | Float64Array;
  indices: Uint32Array;
}

/**
 * Join, cut and intersect on triangles (#892), with Manifold. Each mesh must be closed; the answer is closed too, as
 * loose triangles (nine numbers each), with the faces the tools left in it wound outwards.
 */
export type MeshCombine = (op: "join" | "cut" | "intersect", target: CornerMesh, tools: CornerMesh[]) => Float32Array;

/** Corners in exactly the same place made one, so the triangles share edges. */
export function cornerMesh(t: Float32Array): CornerMesh {
  const at = new Map<number, Map<number, Map<number, number>>>();
  const positions: number[] = [];
  const indices = new Uint32Array(t.length / 3);
  for (let i = 0; i < t.length; i += 3) {
    const x = t[i]!;
    const y = t[i + 1]!;
    const z = t[i + 2]!;
    let ys = at.get(x);
    if (!ys) at.set(x, (ys = new Map()));
    let zs = ys.get(y);
    if (!zs) ys.set(y, (zs = new Map()));
    let n = zs.get(z);
    if (n === undefined) {
      n = positions.length / 3;
      zs.set(z, n);
      positions.push(x, y, z);
    }
    indices[i / 3] = n;
  }
  return { positions: Float32Array.from(positions), indices };
}

const GAPS = "has gaps, so it can't be combined. Check geometry finds them and offers the fix.";

/**
 * Loads Manifold (Apache 2.0, about 230 KB) and hands back the combine. `wasm` is where its WebAssembly file is, for
 * the browser; under Node it is found beside the library.
 */
export async function loadMeshCombine(wasm?: string): Promise<MeshCombine> {
  const { default: Module } = await import("manifold-3d");
  const lib = await Module(wasm ? { locateFile: () => wasm } : undefined);
  lib.setup();
  const { Manifold, Mesh } = lib;
  return (op, target, tools) => {
    const made: { delete(): void }[] = [];
    const solid = (m: CornerMesh, what: string) => {
      try {
        const s = new Manifold(new Mesh({ numProp: 3, vertProperties: Float32Array.from(m.positions), triVerts: m.indices }));
        made.push(s);
        if (s.status() !== "NoError" || s.isEmpty()) throw new Error(String(s.status()));
        return s;
      } catch {
        throw new KernelError("failed", `${what} ${GAPS}`);
      }
    };
    try {
      let out = solid(target, "This mesh");
      for (const t of tools) {
        const tool = solid(t, "The body it is combined with");
        out = op === "join" ? out.add(tool) : op === "cut" ? out.subtract(tool) : out.intersect(tool);
        made.push(out);
      }
      if (out.isEmpty())
        throw new KernelError("failed", op === "intersect" ? "These bodies don't overlap, so nothing would be left." : "Nothing would be left of this body.");
      const mesh = out.getMesh();
      const p = mesh.vertProperties;
      const n = mesh.numProp;
      const tri = mesh.triVerts;
      const soup = new Float32Array(tri.length * 3);
      for (let i = 0; i < tri.length; i++) {
        const v = tri[i]! * n;
        soup[i * 3] = p[v]!;
        soup[i * 3 + 1] = p[v + 1]!;
        soup[i * 3 + 2] = p[v + 2]!;
      }
      return soup;
    } finally {
      for (const m of made) m.delete();
    }
  };
}
