import type { TopoDS_Shape } from "replicad-opencascadejs";
import type { OC } from "./oc";
import { readStep } from "./export";
import { elements } from "./shapes";
import { KernelError } from "../errors";
import { read3mf, readStl } from "../export/mesh";
import { meshName, type ImportFormat } from "../imports";

/**
 * Imports (#82): STEP files come in as exact solids; STL and 3MF meshes are sewn into a solid from their triangles
 * so they can be moved, measured and combined, but not filleted.
 */

export interface ImportedBody {
  name: string;
  shape: TopoDS_Shape;
  /** A mesh with gaps: it stays a shell, which can't be combined. */
  open: boolean;
  triangles?: number;
  /** How far the builder moved it from where the file had it, to stand it on its own origin. */
  at?: { x: number; y: number; z: number };
}

/** Hears how far a long read has got, 0 to 1. */
export type Progress = (fraction: number) => void;

/** How often a mesh's triangle loop says how far it has got. */
const TRIANGLES_PER_TICK = 2000;

/** Whether the triangle at `i` has no area: its corners lie in a line, however far apart they are. */
function flat(t: Float32Array, i: number): boolean {
  const ux = t[i + 3]! - t[i]!,
    uy = t[i + 4]! - t[i + 1]!,
    uz = t[i + 5]! - t[i + 2]!;
  const vx = t[i + 6]! - t[i]!,
    vy = t[i + 7]! - t[i + 1]!,
    vz = t[i + 8]! - t[i + 2]!;
  const cx = uy * vz - uz * vy,
    cy = uz * vx - ux * vz,
    cz = ux * vy - uy * vx;
  const longest = Math.max(ux * ux + uy * uy + uz * uz, vx * vx + vy * vy + vz * vz);
  // Twice the area, squared, against the longest side squared: a height under a ten-millionth of the side.
  return cx * cx + cy * cy + cz * cz <= longest * longest * 1e-14;
}

/** A name for the triangle at `i` that any triangle with the same three corners shares, whichever way it is wound. */
function sameTriangle(t: Float32Array, i: number): string {
  const c = [0, 3, 6].map((k) => `${t[i + k]},${t[i + k + 1]},${t[i + k + 2]}`);
  return c.sort().join("|");
}

/**
 * Sews triangles into a closed solid, or an open shell when they don't close. `progress` hears the triangle loop (to
 * 60%) and the sewing (to 90%); OpenCascade can't say how far its sewing has got, so that part is one step.
 */
export function meshSolid(oc: OC, t: Float32Array, progress?: Progress): { shape: TopoDS_Shape; open: boolean } {
  const sewing = new oc.BRepBuilderAPI_Sewing(1e-4, true, true, true, false);
  const pts: unknown[] = [];
  const seen = new Set<string>();
  try {
    for (let i = 0; i < t.length; i += 9) {
      if (progress && (i / 9) % TRIANGLES_PER_TICK === 0) progress((0.6 * i) / t.length);
      const a = new oc.gp_Pnt(t[i]!, t[i + 1]!, t[i + 2]!);
      const b = new oc.gp_Pnt(t[i + 3]!, t[i + 4]!, t[i + 5]!);
      const c = new oc.gp_Pnt(t[i + 6]!, t[i + 7]!, t[i + 8]!);
      pts.push(a, b, c);
      // Skip slivers: two corners in the same place make no face.
      if (a.Distance(b) < 1e-7 || b.Distance(c) < 1e-7 || c.Distance(a) < 1e-7) continue;
      // Skip a triangle with no area (its corners in a line) and one the file has already given (#865): either
      // leaves a doubled or empty face, and the skin then closes without sewing into a solid.
      if (flat(t, i)) continue;
      const key = sameTriangle(t, i);
      if (seen.has(key)) continue;
      seen.add(key);
      const e1 = new oc.BRepBuilderAPI_MakeEdge(a, b);
      const e2 = new oc.BRepBuilderAPI_MakeEdge(b, c);
      const e3 = new oc.BRepBuilderAPI_MakeEdge(c, a);
      const w = new oc.BRepBuilderAPI_MakeWire(e1.Edge(), e2.Edge(), e3.Edge());
      const f = new oc.BRepBuilderAPI_MakeFace(w.Wire(), true);
      if (f.IsDone()) sewing.Add(f.Face());
      for (const x of [e1, e2, e3, w, f]) x.delete();
    }
    progress?.(0.6);
    sewing.Perform(new oc.Message_ProgressRange());
    progress?.(0.9);
    const sewn = sewing.SewedShape();
    const open = sewing.NbFreeEdges() > 0;
    const shells = elements(oc, sewn, "shell");
    if (open || shells.length !== 1) return { shape: sewn, open: true };
    const fix = new oc.ShapeFix_Solid();
    let solid: TopoDS_Shape = fix.SolidFromShell(oc.TopoDS.Shell(shells[0]!));
    fix.delete();
    // Flat runs of triangles become one face each, so a printed cube reads as six faces, not twelve.
    const unify = new oc.ShapeUpgrade_UnifySameDomain(solid, true, true, false);
    try {
      unify.Build();
      solid = unify.Shape();
    } catch {
      // Keep the triangles as faces.
    } finally {
      unify.delete();
    }
    return { shape: solid, open: false };
  } finally {
    sewing.delete();
    for (const p of pts) (p as { delete(): void }).delete();
  }
}

/** The bodies in an imported file. */
export function readImport(oc: OC, format: ImportFormat, data: Uint8Array, base: string, progress?: Progress): ImportedBody[] {
  const buf = data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer;
  if (format === "step") {
    const bodies = readStep(oc, data, progress);
    return bodies.map((b, i) => ({ name: bodies.length === 1 ? base : `${base} ${i + 1}`, shape: b.shape, open: false }));
  }
  const meshes = format === "stl" ? [{ name: base, triangles: readStl(buf) }] : read3mf(buf);
  if (!meshes.length) throw new KernelError("failed", "That file has no shapes in it.");
  // Each mesh takes its share of the bar by its triangles.
  const total = meshes.reduce((n, m) => n + m.triangles.length, 0) || 1;
  let before = 0;
  return meshes.map((m) => {
    const from = before;
    before += m.triangles.length;
    const share = m.triangles.length / total;
    const made = meshSolid(oc, m.triangles, progress && ((f) => progress(from / total + f * share)));
    return { name: meshName(format, m.name, base), ...made, triangles: m.triangles.length / 9 };
  });
}

/** The triangles of one body of a mesh file, as the file has them (#437), or null for a STEP file. */
/** Every mesh in an STL or 3MF file, as loose triangles where the file has them. */
export function importMeshes(format: ImportFormat, data: Uint8Array, base: string): { name: string; triangles: Float32Array }[] {
  if (format === "step") return [];
  const buf = data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer;
  return format === "stl"
    ? [{ name: base, triangles: readStl(buf) }]
    : read3mf(buf).map((m) => ({ name: meshName(format, m.name, base), triangles: m.triangles }));
}

export function importTriangles(format: ImportFormat, data: Uint8Array, index: number): Float32Array | null {
  if (format === "step") return null;
  const buf = data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer;
  return format === "stl" ? (index === 0 ? readStl(buf) : null) : (read3mf(buf)[index]?.triangles ?? null);
}
