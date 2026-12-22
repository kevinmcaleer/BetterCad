import { MeshoptSimplifier } from "meshoptimizer/meshopt_simplifier.module.js";
import { smooth } from "./smooth";
import { remesh } from "./remesh";
import { scale } from "./scale";
import { weld } from "./weld";

/** The mesh steps that need code loaded on demand: the model builder is handed these once they are ready. */
export interface MeshTools {
  /** Fewer triangles in the same shape (#888): `keep` is the share kept, 0 to 1. Open edges stay where they are. */
  reduce(triangles: Float32Array, keep: number): Float32Array;
  /** Bumps evened out without shrinking (#890): `strength` is 1 to 100. Open edges stay where they are. */
  smooth(triangles: Float32Array, strength: number): { triangles: Float32Array; moved: number };
  /** Corners within `distance` mm made one corner, so seams that almost meet do (#865). */
  weld(triangles: Float32Array, distance: number): { triangles: Float32Array; moved: number; dropped: number };
  /** The triangles rebuilt with edges about `length` mm long (#889). Sharp edges and open rims keep their line. */
  remesh(triangles: Float32Array, length: number): { triangles: Float32Array; sharp: number };
  /** The mesh `factor` times its size, about the middle of its base (#894). */
  scale(triangles: Float32Array, factor: number): { triangles: Float32Array; about: [number, number, number] };
}

/** Corners in exactly the same place made one, so the triangles share edges: positions, and three numbers a triangle. */
function indexed(t: Float32Array): { positions: Float32Array; indices: Uint32Array } {
  const at = new Map<string, number>();
  const positions: number[] = [];
  const indices = new Uint32Array(t.length / 3);
  for (let i = 0; i < t.length; i += 3) {
    const key = `${t[i]},${t[i + 1]},${t[i + 2]}`;
    let n = at.get(key);
    if (n === undefined) {
      n = positions.length / 3;
      at.set(key, n);
      positions.push(t[i]!, t[i + 1]!, t[i + 2]!);
    }
    indices[i / 3] = n;
  }
  return { positions: Float32Array.from(positions), indices };
}

function reduce(t: Float32Array, keep: number): Float32Array {
  const { positions, indices } = indexed(t);
  // Never under a tetrahedron's worth; the simplifier stops sooner where going on would fold the skin over.
  const target = Math.max(12, Math.floor((indices.length * keep) / 3) * 3);
  if (target >= indices.length) return t;
  const [kept] = MeshoptSimplifier.simplify(indices, positions, 3, target, 1, ["LockBorder"]);
  const out = new Float32Array(kept.length * 3);
  for (let i = 0; i < kept.length; i++) out.set(positions.subarray(kept[i]! * 3, kept[i]! * 3 + 3), i * 3);
  return out;
}

/** Loads the simplifier (a small WebAssembly module inside its script) and hands back the mesh tools. */
export async function loadMeshTools(): Promise<MeshTools> {
  await MeshoptSimplifier.ready;
  return { reduce, smooth, weld, remesh, scale };
}
