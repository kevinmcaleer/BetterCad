import type { TopoDS_Shape, TopoDS_Face } from "replicad-opencascadejs";
import type { OC } from "./oc";
import { KernelError, mm } from "../errors";
import { boolean, boundingBox, count, edgeNumbering, elements, guard, valid, type Tracker } from "./shapes";

/**
 * Surface bodies (epic #842): bodies with no inside, one face or many joined at their edges. A surface is taken off
 * another body's faces (Offset surface, #873, #876) and given a thickness to make a solid again (Thicken, #874).
 * Every function returns a new shape and leaves its inputs alone. Sizes in mm.
 */

type V3 = [number, number, number];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: V3): V3 => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};

const range = (oc: OC) => new oc.Message_ProgressRange();

/** Whether a shape is a surface: it has faces but no solid. */
export function isSurface(oc: OC, shape: TopoDS_Shape): boolean {
  return count(oc, shape, "solid") === 0;
}

/** The middle of an edge and the direction it runs there. */
function edgeMiddle(oc: OC, e: TopoDS_Shape): { at: V3; along: V3 } {
  const c = new oc.BRepAdaptor_Curve(oc.TopoDS.Edge(e));
  const u = (c.FirstParameter() + c.LastParameter()) / 2;
  const p = new oc.gp_Pnt();
  const v = new oc.gp_Vec();
  c.D1(u, p, v);
  const out = { at: [p.X(), p.Y(), p.Z()] as V3, along: unit([v.X(), v.Y(), v.Z()]) };
  for (const x of [c, p, v]) x.delete();
  return out;
}

/** A face's outward normal at the point of it nearest `near` (its own side: a reversed face's normal is turned). */
function normalAt(oc: OC, face: TopoDS_Face, near: V3): V3 {
  const at = new oc.gp_Pnt(...near);
  const surf = new oc.BRepAdaptor_Surface(face, true);
  let uv: [number, number] = [(surf.FirstUParameter() + surf.LastUParameter()) / 2, (surf.FirstVParameter() + surf.LastVParameter()) / 2];
  try {
    const proj = new oc.GeomAPI_ProjectPointOnSurf(at, oc.BRep_Tool.Surface(face));
    if (proj.IsDone() && proj.NbPoints() > 0) {
      const r = proj.LowerDistanceParameters();
      uv = [r.U, r.V];
    }
    proj.delete();
  } catch {
    // The face's middle will do.
  }
  const p = new oc.gp_Pnt();
  const du = new oc.gp_Vec();
  const dv = new oc.gp_Vec();
  surf.D1(uv[0], uv[1], p, du, dv);
  let n = unit(cross([du.X(), du.Y(), du.Z()], [dv.X(), dv.Y(), dv.Z()]));
  if (face.Orientation() === oc.TopAbs_Orientation.TopAbs_REVERSED) n = [-n[0], -n[1], -n[2]];
  for (const x of [at, surf, p, du, dv]) x.delete();
  return n;
}

/** Each edge of a shape with the faces that use it. Free edges have one; a seam counts its face once. */
function edgeFaces(oc: OC, shape: TopoDS_Shape): { edge: TopoDS_Shape; faces: TopoDS_Face[] }[] {
  const edges = elements(oc, shape, "edge");
  const number = edgeNumbering(oc, edges);
  const out = edges.map((edge) => ({ edge, faces: [] as TopoDS_Face[] }));
  for (const f of elements(oc, shape, "face")) {
    const face = oc.TopoDS.Face(f);
    for (const e of elements(oc, f, "edge")) {
      // A seam (a cylinder's own join) or a degenerate edge (a sphere's pole) is not a boundary.
      if (oc.BRep_Tool.IsClosed(oc.TopoDS.Edge(e), face) || oc.BRep_Tool.Degenerated(oc.TopoDS.Edge(e))) continue;
      const i = number(e);
      if (i >= 0) out[i]!.faces.push(face);
    }
  }
  return out;
}

/** The edges of a surface that only one face uses: where it stops. */
export function openEdges(oc: OC, shape: TopoDS_Shape): TopoDS_Shape[] {
  return edgeFaces(oc, shape)
    .filter((e) => e.faces.length === 1)
    .map((e) => e.edge);
}

/** Whether every edge two faces share is smooth: their normals agree there to within a degree. */
function smooth(oc: OC, shape: TopoDS_Shape): boolean {
  for (const { edge, faces } of edgeFaces(oc, shape)) {
    if (faces.length !== 2) continue;
    const { at } = edgeMiddle(oc, edge);
    if (dot(normalAt(oc, faces[0]!, at), normalAt(oc, faces[1]!, at)) < Math.cos(Math.PI / 180)) return false;
  }
  return true;
}

/** Faces joined where their edges meet, as one surface (a face, or a shell of several). */
function sew(oc: OC, faces: TopoDS_Shape[], tolerance = 1e-4): TopoDS_Shape {
  const sewing = new oc.BRepBuilderAPI_Sewing(tolerance, true, true, true, false);
  try {
    for (const f of faces) sewing.Add(f);
    sewing.Perform(range(oc));
    const out = sewing.SewedShape();
    if (!out || out.IsNull()) throw new KernelError("failed", "Those faces could not be joined into a surface.");
    return out;
  } finally {
    sewing.delete();
  }
}

/**
 * A surface made from faces of `source` (numbered as `elements` lists them), moved `offset` mm along their normals:
 * out of the body when positive, into it when negative, and a plain copy at 0. Faces that touch stay joined, and
 * stretch or shrink to keep meeting once offset.
 */
export function sheetOf(oc: OC, source: TopoDS_Shape, faceIndices: number[], offset: number): TopoDS_Shape {
  const all = elements(oc, source, "face");
  if (!faceIndices.length) throw new KernelError("reference-missing", "Pick at least one face to make a surface from.");
  const picked = [...new Set(faceIndices)].map((i) => {
    const f = all[i];
    if (!f) throw new KernelError("reference-missing", "A face picked for the surface is not there any more. Pick it again.");
    return f;
  });
  const sheet = guard(oc, "failed", "Those faces could not be joined into a surface.", () => sew(oc, picked));
  if (!(Math.abs(offset) > 1e-9)) return sheet;
  const why = `Those faces can't be offset by ${mm(Math.abs(offset))}. Try a smaller distance, or fewer faces.`;
  return guard(oc, "failed", why, () => {
    const out = offsetSheet(oc, sheet, offset);
    if (!out) throw new KernelError("failed", why);
    return out;
  });
}

/** A surface's parallel, `d` mm along its normals, its faces still meeting. Null when it can't be made. */
function offsetSheet(oc: OC, sheet: TopoDS_Shape, d: number): TopoDS_Shape | null {
  const faces = count(oc, sheet, "face");
  const attempt = (join: boolean): TopoDS_Shape | null => {
    const mk = new oc.BRepOffsetAPI_MakeOffsetShape();
    try {
      if (join) mk.PerformByJoin(sheet, d, 1e-4, oc.BRepOffset_Mode.BRepOffset_Skin, false, false, oc.GeomAbs_JoinType.GeomAbs_Intersection, false, range(oc));
      else mk.PerformBySimple(sheet, d);
      if (!mk.IsDone()) return null;
      const out = mk.Shape();
      // A join that ran away gives faces a kilometre wide, or loses some: only a like-for-like result will do.
      if (!out || out.IsNull() || count(oc, out, "face") !== faces || count(oc, out, "solid") || !valid(oc, out)) return null;
      const box = boundingBox(oc, out);
      const big = box.max.some((v, i) => !(Math.abs(v) < 1e5) || !(Math.abs(box.min[i]!) < 1e5));
      return big ? null : out;
    } catch {
      return null;
    } finally {
      mk.delete();
    }
  };
  // Smooth runs offset face by face and stay joined; creased ones need their faces stretched to meet again.
  return smooth(oc, sheet) ? (attempt(false) ?? attempt(true)) : (attempt(true) ?? null);
}

export type ThickenSide = "out" | "in" | "both";

/**
 * Thicken (#874): a surface given a wall `thickness` mm thick, making a solid. `out` grows along the faces' normals,
 * `in` against them, and `both` half each way. The wall's edge is square to the surface.
 */
export function thicken(oc: OC, sheet: TopoDS_Shape, thickness: number, side: ThickenSide = "out", t?: Tracker): TopoDS_Shape {
  if (!(thickness > 0)) throw new KernelError("invalid-size", "Thicken needs a thickness above 0 mm.");
  if (!isSurface(oc, sheet)) throw new KernelError("failed", "Thicken works on a surface. This body is already solid.");
  const why = `This surface can't be made ${mm(thickness)} thick. Try a thinner wall, or the other side.`;
  return guard(oc, "failed", why, () => {
    if (side === "both") {
      const a = slab(oc, sheet, thickness / 2);
      const b = slab(oc, sheet, -thickness / 2);
      if (!a || !b) throw new KernelError("failed", why);
      return boolean(oc, "join", a, [b], t);
    }
    const out = slab(oc, sheet, side === "out" ? thickness : -thickness);
    if (!out) throw new KernelError("failed", why);
    return out;
  });
}

/** The solid between a surface and its parallel `d` mm away. Null when it can't be made. */
function slab(oc: OC, sheet: TopoDS_Shape, d: number): TopoDS_Shape | null {
  const made = smooth(oc, sheet) ? simpleSlab(oc, sheet, d) : null;
  return made ?? walledSlab(oc, sheet, d);
}

/** A closed shell as a solid that faces outward, or null when it is not a sound one. */
function solidFrom(oc: OC, shape: TopoDS_Shape): TopoDS_Shape | null {
  let solid = shape;
  if (!count(oc, shape, "solid")) {
    const shells = elements(oc, shape, "shell");
    if (shells.length !== 1) return null;
    const fix = new oc.ShapeFix_Solid();
    solid = fix.SolidFromShell(oc.TopoDS.Shell(shells[0]!));
    fix.delete();
  }
  if (volume(oc, solid) < 0) solid = solid.Reversed();
  return valid(oc, solid) && volume(oc, solid) > 1e-9 ? solid : null;
}

function volume(oc: OC, shape: TopoDS_Shape): number {
  const props = new oc.GProp_GProps();
  oc.BRepGProp.VolumeProperties(shape, props, false, false, false);
  const v = props.Mass();
  props.delete();
  return v;
}

/** OpenCascade's own thick solid: right for one face or a smooth run, where no faces need stretching. */
function simpleSlab(oc: OC, sheet: TopoDS_Shape, d: number): TopoDS_Shape | null {
  const mk = new oc.BRepOffsetAPI_MakeThickSolid();
  try {
    mk.MakeThickSolidBySimple(sheet, d);
    if (!mk.IsDone()) return null;
    return solidFrom(oc, mk.Shape());
  } catch {
    return null;
  } finally {
    mk.delete();
  }
}

/**
 * A creased surface: its parallel made with the faces stretched to meet, then a wall run from every open edge to the
 * matching edge of the parallel, and the lot sewn into a solid.
 */
function walledSlab(oc: OC, sheet: TopoDS_Shape, d: number): TopoDS_Shape | null {
  const other = offsetSheet(oc, sheet, d);
  if (!other) return null;
  const theirs = openEdges(oc, other);
  const walls: TopoDS_Shape[] = [];
  for (const { edge, faces } of edgeFaces(oc, sheet)) {
    if (faces.length !== 1) continue;
    const { at, along } = edgeMiddle(oc, edge);
    const n = normalAt(oc, faces[0]!, at);
    const want: V3 = [at[0] + n[0] * d, at[1] + n[1] * d, at[2] + n[2] * d];
    // The matching edge passes through the point straight off this one's middle, running the same way.
    let best: TopoDS_Shape | null = null;
    let bestOff = 1e-3;
    for (const e of theirs) {
      const m = edgeMiddle(oc, e);
      if (Math.abs(dot(m.along, along)) < 0.99) continue;
      const mkv = new oc.BRepBuilderAPI_MakeVertex(new oc.gp_Pnt(...want));
      const dist = new oc.BRepExtrema_DistShapeShape();
      dist.LoadS1(mkv.Vertex());
      dist.LoadS2(e);
      dist.Perform(range(oc));
      const off = dist.IsDone() && dist.NbSolution() > 0 ? dist.Value() : Infinity;
      mkv.delete();
      dist.delete();
      if (off < bestOff) [best, bestOff] = [e, off];
    }
    if (!best) return null;
    const wall = ruled(oc, edge, best);
    if (!wall) return null;
    walls.push(wall);
  }
  try {
    const closed = sew(oc, [...elements(oc, sheet, "face"), ...elements(oc, other, "face"), ...walls], 1e-4);
    if (openEdges(oc, closed).length) return null;
    return solidFrom(oc, closed);
  } catch {
    return null;
  }
}

/** A straight-sided face between two edges that run side by side. */
function ruled(oc: OC, a: TopoDS_Shape, b: TopoDS_Shape): TopoDS_Shape | null {
  const wire = (e: TopoDS_Shape) => {
    const mk = new oc.BRepBuilderAPI_MakeWire(oc.TopoDS.Edge(e));
    const w = mk.Wire();
    mk.delete();
    return w;
  };
  const mk = new oc.BRepOffsetAPI_ThruSections(false, true, 1e-6);
  try {
    mk.CheckCompatibility(false);
    mk.AddWire(wire(a));
    mk.AddWire(wire(b));
    mk.Build(range(oc));
    if (!mk.IsDone()) return null;
    const out = mk.Shape();
    return out && !out.IsNull() && count(oc, out, "face") ? out : null;
  } catch {
    return null;
  } finally {
    mk.delete();
  }
}

/**
 * Stitch (#880): two surfaces joined where their edges meet within `tolerance` mm. When nothing is left open the
 * result is a solid. Throws when no edge of one meets an edge of the other.
 */
export function stitch(oc: OC, a: TopoDS_Shape, b: TopoDS_Shape, tolerance = 0.01): TopoDS_Shape {
  if (!(tolerance > 0)) throw new KernelError("invalid-size", "Stitch needs a tolerance above 0 mm.");
  if (!isSurface(oc, a) || !isSurface(oc, b)) throw new KernelError("failed", "Stitch joins surfaces. A solid has nothing left to join.");
  const why = `These surfaces don't meet within ${mm(tolerance)}. Move them together, or raise the tolerance.`;
  return guard(oc, "failed", why, () => {
    const before = openEdges(oc, a).length + openEdges(oc, b).length;
    const out = sew(oc, [...elements(oc, a, "face"), ...elements(oc, b, "face")], tolerance);
    const left = openEdges(oc, out).length;
    if (left >= before) throw new KernelError("failed", why);
    return (left ? null : solidFrom(oc, out)) ?? out;
  });
}

/** A body with some of its faces taken away (Unstitch, #880): what is left, as a surface. */
export function withoutFaces(oc: OC, source: TopoDS_Shape, faceIndices: number[]): TopoDS_Shape {
  const gone = new Set(faceIndices);
  const rest = elements(oc, source, "face").filter((_f, i) => !gone.has(i));
  if (!rest.length) throw new KernelError("failed", "That would take every face off the body. Leave at least one.");
  return guard(oc, "failed", "Those faces could not be taken off the body.", () => sew(oc, rest));
}

/** Both ends of an edge. */
function edgeEnds(oc: OC, e: TopoDS_Shape): [V3, V3] {
  const c = new oc.BRepAdaptor_Curve(oc.TopoDS.Edge(e));
  const a = c.Value(c.FirstParameter());
  const b = c.Value(c.LastParameter());
  const out: [V3, V3] = [
    [a.X(), a.Y(), a.Z()],
    [b.X(), b.Y(), b.Z()],
  ];
  for (const x of [c, a, b]) x.delete();
  return out;
}
const near = (a: V3, b: V3, tol = 1e-5) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) < tol;

/**
 * The picked edges in order round a closed loop. One picked open edge stands for the whole run of open edges it is
 * on (a hole in a surface, or its rim). Throws with where the gap is when they don't close.
 */
function loopOf(oc: OC, source: TopoDS_Shape, edgeIndices: number[]): TopoDS_Shape[] {
  const all = elements(oc, source, "edge");
  const picked = [...new Set(edgeIndices)].map((i) => {
    const e = all[i];
    if (!e) throw new KernelError("reference-missing", "An edge picked for the patch is not there any more. Pick it again.");
    return e;
  });
  if (!picked.length) throw new KernelError("reference-missing", "Pick the edges round the gap to patch.");
  let pool = picked;
  let from = picked[0]!;
  if (picked.length === 1) {
    const free = openEdges(oc, source);
    const i = edgeNumbering(oc, free)(from);
    if (i >= 0) [pool, from] = [free, free[i]!];
  }
  const ends = new Map(pool.map((e) => [e, edgeEnds(oc, e)]));
  const loop = [from];
  const [start, first] = ends.get(from)!;
  let tip = first;
  const used = new Set<TopoDS_Shape>(loop);
  while (!near(tip, start)) {
    const next = pool.find((e) => !used.has(e) && (near(ends.get(e)![0], tip) || near(ends.get(e)![1], tip)));
    if (!next) {
      const at = tip.map((v) => +v.toFixed(1)).join(", ");
      throw new KernelError("failed", `Those edges don't make a closed loop. There is a gap at ${at} mm.`);
    }
    used.add(next);
    loop.push(next);
    const [p, q] = ends.get(next)!;
    tip = near(p, tip) ? q : p;
  }
  if (pool === picked && loop.length !== picked.length) throw new KernelError("failed", "Those edges make more than one loop. Patch one loop at a time.");
  return loop;
}

/**
 * Patch (#871): a closed loop of edges of `source` filled with a surface. A flat loop gets a flat face; any other a
 * smooth one through its edges. With `tangent`, the patch leaves each open edge in line with the face beside it.
 */
export function patch(oc: OC, source: TopoDS_Shape, edgeIndices: number[], tangent = false): TopoDS_Shape {
  const loop = loopOf(oc, source, edgeIndices);
  const why = "That loop could not be patched. Try it without Tangent, or patch it in two halves.";
  return guard(oc, "failed", why, () => {
    if (!tangent) {
      const flat = flatFace(oc, loop);
      if (flat) return flat;
    }
    const beside = new Map<TopoDS_Shape, TopoDS_Face>();
    if (tangent) {
      const number = edgeNumbering(oc, loop);
      for (const { edge, faces } of edgeFaces(oc, source)) {
        const i = number(edge);
        if (i >= 0 && faces.length === 1) beside.set(loop[i]!, faces[0]!);
      }
    }
    const fill = new oc.BRepOffsetAPI_MakeFilling(3, 15, 2, false, 1e-5, 1e-4, 1e-2, 0.1, 8, 9);
    try {
      for (const e of loop) {
        const face = beside.get(e);
        if (face) fill.Add(oc.TopoDS.Edge(e), face, oc.GeomAbs_Shape.GeomAbs_G1, true);
        else fill.Add(oc.TopoDS.Edge(e), oc.GeomAbs_Shape.GeomAbs_C0, true);
      }
      fill.Build(range(oc));
      if (!fill.IsDone()) throw new KernelError("failed", why);
      const out = fill.Shape();
      if (!out || out.IsNull() || !count(oc, out, "face") || !valid(oc, out)) throw new KernelError("failed", why);
      return out;
    } finally {
      fill.delete();
    }
  });
}

/** The flat face a loop of edges bounds, or null when they are not all in one plane. */
function flatFace(oc: OC, loop: TopoDS_Shape[]): TopoDS_Shape | null {
  const mkw = new oc.BRepBuilderAPI_MakeWire();
  try {
    for (const e of loop) mkw.Add(oc.TopoDS.Edge(e));
    if (!mkw.IsDone()) return null;
    const mkf = new oc.BRepBuilderAPI_MakeFace(mkw.Wire(), true);
    try {
      if (!mkf.IsDone()) return null;
      const f = mkf.Face();
      return valid(oc, f) ? f : null;
    } finally {
      mkf.delete();
    }
  } catch {
    return null;
  } finally {
    mkw.delete();
  }
}

/**
 * A swept solid opened into a surface (#870): its flat end caps taken away, leaving the walls its outline swept.
 * `across` is the way an extrude went (its caps face along it); `round` the axis of a revolve (its caps face square
 * to it). A full turn has no caps: it is left closed, but as a surface.
 */
export function uncapped(oc: OC, solid: TopoDS_Shape, how: { across: V3 } | { round: V3 }): TopoDS_Shape {
  const d = unit("across" in how ? how.across : how.round);
  const caps: number[] = [];
  elements(oc, solid, "face").forEach((f, i) => {
    const surf = new oc.BRepAdaptor_Surface(oc.TopoDS.Face(f), true);
    if (surf.GetType() === oc.GeomAbs_SurfaceType.GeomAbs_Plane) {
      const a = surf.Plane().Axis().Direction();
      const along = Math.abs(a.X() * d[0] + a.Y() * d[1] + a.Z() * d[2]);
      if ("across" in how ? along > 1 - 1e-9 : along < 1e-9) caps.push(i);
    }
    surf.delete();
  });
  return withoutFaces(oc, solid, caps);
}
