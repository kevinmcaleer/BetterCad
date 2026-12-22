import type { TopoDS_Shape, TopoDS_Face } from "replicad-opencascadejs";
import type { OC } from "./oc";
import { KernelError, mm } from "../errors";
import { boolean, boundingBox, count, edgeNumbering, elements, frontOf, guard, shapesOfList, together, valid, type Tracker } from "./shapes";
import type { Plane } from "../pattern";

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

/** One hole of a body: the open edges round it, in order, and how far across it is. */
interface Rim {
  loop: TopoDS_Shape[];
  corners: V3[];
  size: number;
}

/** The open edges of a body, sorted into the closed loops they make. Runs that don't close are in `stray`. */
function rims(oc: OC, shape: TopoDS_Shape): { rims: Rim[]; stray: number } {
  const free = openEdges(oc, shape).map((edge) => ({ edge, ends: edgeEnds(oc, edge), used: false }));
  const key = (p: V3) => p.map((v) => Math.round(v * 1e4)).join(",");
  const at = new Map<string, (typeof free)[number][]>();
  for (const f of free) for (const p of f.ends) at.set(key(p), [...(at.get(key(p)) ?? []), f]);
  const out: Rim[] = [];
  let stray = 0;
  for (const first of free) {
    if (first.used) continue;
    first.used = true;
    const loop = [first.edge];
    const corners: V3[] = [first.ends[0]];
    let tip = first.ends[1];
    let closed = key(tip) === key(first.ends[0]);
    while (!closed) {
      const next = (at.get(key(tip)) ?? []).find((f) => !f.used);
      if (!next) break;
      next.used = true;
      loop.push(next.edge);
      corners.push(tip);
      tip = key(next.ends[0]) === key(tip) ? next.ends[1] : next.ends[0];
      closed = key(tip) === key(first.ends[0]);
    }
    if (!closed) {
      stray++;
      continue;
    }
    const lo = [0, 1, 2].map((k) => Math.min(...corners.map((c) => c[k]!)));
    const hi = [0, 1, 2].map((k) => Math.max(...corners.map((c) => c[k]!)));
    out.push({ loop, corners, size: Math.hypot(hi[0]! - lo[0]!, hi[1]! - lo[1]!, hi[2]! - lo[2]!) });
  }
  return { rims: out, stray };
}

/** A fan of flat triangles from the middle of a rim to each of its edges: a fill that always closes a straight-edged hole. */
function fan(oc: OC, rim: Rim): TopoDS_Shape[] {
  const n = rim.corners.length;
  const mid = [0, 1, 2].map((k) => rim.corners.reduce((t, c) => t + c[k]!, 0) / n) as V3;
  const out: TopoDS_Shape[] = [];
  for (let i = 0; i < n; i++) {
    const pts = [rim.corners[i]!, rim.corners[(i + 1) % n]!, mid].map((c) => new oc.gp_Pnt(c[0], c[1], c[2]));
    const e = [0, 1, 2].map((k) => new oc.BRepBuilderAPI_MakeEdge(pts[k]!, pts[(k + 1) % 3]!));
    const w = new oc.BRepBuilderAPI_MakeWire(e[0]!.Edge(), e[1]!.Edge(), e[2]!.Edge());
    const f = new oc.BRepBuilderAPI_MakeFace(w.Wire(), true);
    if (f.IsDone()) out.push(f.Face());
    for (const x of [...pts, ...e, w, f]) x.delete();
  }
  return out;
}

/** What Close holes did. */
export interface Closed {
  shape: TopoDS_Shape;
  /** Holes filled, and holes left: bigger than `under`, or a run of open edges that is not a closed loop. */
  filled: number;
  left: number;
}

/**
 * Close holes (#864): every hole of a body filled, or every hole no more than `under` mm across. A hole whose rim
 * lies in a plane gets one flat face; any other a fan of flat triangles from its middle. When nothing is left open
 * the result is a solid. Throws when there is nothing to close.
 */
export function closeHoles(oc: OC, source: TopoDS_Shape, under?: number): Closed {
  if (under !== undefined && !(under > 0)) throw new KernelError("invalid-size", "The hole size needs to be above 0 mm.");
  if (!isSurface(oc, source)) throw new KernelError("failed", "This body has no holes: it is already a closed solid.");
  const found = rims(oc, source);
  const take = found.rims.filter((r) => under === undefined || r.size <= under);
  if (!take.length) {
    if (found.rims.length)
      throw new KernelError("failed", `No hole here is ${mm(under!)} across or less. The smallest is ${mm(Math.min(...found.rims.map((r) => r.size)))}.`);
    throw new KernelError("failed", "This body has no closed rim to fill. Its open edges don't make loops.");
  }
  return guard(oc, "failed", "Those holes could not be closed.", () => {
    const fills = take.flatMap((r) => {
      const flat = flatFace(oc, r.loop);
      return flat ? [flat] : fan(oc, r);
    });
    const out = sew(oc, [...elements(oc, source, "face"), ...fills]);
    const open = openEdges(oc, out).length;
    const left = found.rims.length - take.length + found.stray;
    return { shape: (open ? null : solidFrom(oc, out)) ?? out, filled: take.length, left };
  });
}

/**
 * Erase and fill (#891): the picked faces taken off a body, and the gaps they leave filled as Close holes fills
 * them: one flat face where the rim lies in a plane, else a fan of flat triangles. Holes the body already had stay
 * open. When nothing is left open the result is a solid.
 */
export function eraseAndFill(oc: OC, source: TopoDS_Shape, faceIndices: number[]): TopoDS_Shape {
  const all = elements(oc, source, "face");
  const gone = new Set(faceIndices.filter((i) => i >= 0 && i < all.length));
  if (!gone.size) throw new KernelError("failed", "Pick at least one face to erase.");
  if (gone.size >= all.length) throw new KernelError("failed", "That would erase every face. Leave some of the body.");
  const key = (r: Rim) =>
    r.corners
      .map((p) => p.map((v) => Math.round(v * 1e4)).join(","))
      .sort()
      .join("|");
  const before = new Set(isSurface(oc, source) ? rims(oc, source).rims.map(key) : []);
  return guard(oc, "failed", "Those faces could not be erased and filled.", () => {
    const rest = all.filter((_f, i) => !gone.has(i));
    const cut = sew(oc, rest);
    const found = rims(oc, cut);
    const take = found.rims.filter((r) => !before.has(key(r)));
    if (!take.length) throw new KernelError("failed", "The gap those faces leave has no closed rim to fill. Leave it open instead.");
    const fills = take.flatMap((r) => {
      const flat = flatFace(oc, r.loop);
      return flat ? [flat] : fan(oc, r);
    });
    const out = sew(oc, [...elements(oc, cut, "face"), ...fills]);
    return (openEdges(oc, out).length ? null : solidFrom(oc, out)) ?? out;
  });
}

/**
 * Remove loose bits (#865): the separate skins of a body that are much smaller than it, taken away. A skin is loose
 * when it is under `under` mm across (left out: 2% of the body's size, as Check geometry counts them) and is not the
 * biggest. When one closed skin is left the result is a solid. Throws when there is nothing to remove.
 */
export function removeLoose(oc: OC, source: TopoDS_Shape, under?: number): { shape: TopoDS_Shape; removed: number } {
  if (under !== undefined && !(under > 0)) throw new KernelError("invalid-size", "The size needs to be above 0 mm.");
  const shells = elements(oc, source, "shell");
  const across = (x: TopoDS_Shape) => {
    const q = boundingBox(oc, x);
    return Math.hypot(q.max[0] - q.min[0], q.max[1] - q.min[1], q.max[2] - q.min[2]);
  };
  const sizes = shells.map(across);
  const biggest = Math.max(0, ...sizes);
  const small = under ?? across(source) * 0.02;
  const keep = shells.filter((_s, i) => !(sizes[i]! < biggest && sizes[i]! < small));
  if (keep.length === shells.length) {
    const why = shells.length > 1 ? `No separate piece here is under ${mm(small)} across.` : "This body is one piece, so it has no loose bits.";
    throw new KernelError("failed", why);
  }
  return guard(oc, "failed", "The loose bits could not be removed.", () => {
    const out =
      keep.length === 1
        ? keep[0]!
        : sew(
            oc,
            keep.flatMap((k) => elements(oc, k, "face")),
          );
    const closed = !openEdges(oc, out).length;
    return { shape: (closed ? solidFrom(oc, out) : null) ?? out, removed: shells.length - keep.length };
  });
}

/** A body's separate skins, biggest first; equal ones in the order of their lowest corners, so the order holds. */
function skins(oc: OC, source: TopoDS_Shape): TopoDS_Shape[] {
  const rows = elements(oc, source, "shell").map((s) => {
    const q = boundingBox(oc, s);
    return { s, min: q.min, across: Math.hypot(q.max[0] - q.min[0], q.max[1] - q.min[1], q.max[2] - q.min[2]) };
  });
  const near = (a: number, b: number) => Math.abs(a - b) < 1e-6;
  rows.sort((a, b) => {
    if (!near(a.across, b.across)) return b.across - a.across;
    for (const i of [0, 1, 2]) if (!near(a.min[i]!, b.min[i]!)) return a.min[i]! - b.min[i]!;
    return 0;
  });
  return rows.map((r) => r.s);
}

/**
 * Separate (#893): one piece of a body that is several separate skins. `index` counts the pieces biggest first.
 * With `others`, the result is the body without that many of the pieces after `index`: what the source keeps once
 * each of them has become a body of its own. A closed skin on its own comes back as a solid.
 */
export function pieceOf(oc: OC, source: TopoDS_Shape, index: number, others = 0): TopoDS_Shape {
  const all = skins(oc, source);
  if (all.length < 2) throw new KernelError("failed", "This body is one piece, so there is nothing to separate.");
  if (!all[index]) throw new KernelError("failed", `This body now has ${all.length} pieces, so this one is gone.`);
  const keep = others ? all.filter((_s, i) => i <= index || i > index + others) : [all[index]!];
  return guard(oc, "failed", "The pieces could not be separated.", () => {
    const out =
      keep.length === 1
        ? keep[0]!
        : sew(
            oc,
            keep.flatMap((k) => elements(oc, k, "face")),
          );
    return (openEdges(oc, out).length ? null : solidFrom(oc, out)) ?? out;
  });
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

/** How far a point is from a shape, in mm. */
function distanceTo(oc: OC, at: V3, shape: TopoDS_Shape): number {
  const p = new oc.gp_Pnt(...at);
  const mkv = new oc.BRepBuilderAPI_MakeVertex(p);
  const dist = new oc.BRepExtrema_DistShapeShape();
  try {
    dist.LoadS1(mkv.Vertex());
    dist.LoadS2(shape);
    dist.Perform(range(oc));
    return dist.IsDone() && dist.NbSolution() > 0 ? dist.Value() : Infinity;
  } catch {
    return Infinity;
  } finally {
    for (const x of [p, mkv, dist]) x.delete();
  }
}

/**
 * A surface cut along where `tool` crosses it, as its pieces: each a list of face numbers of `shape`. Faces stay in
 * one piece when they share an edge the cut did not make.
 */
function cutPieces(oc: OC, sheet: TopoDS_Shape, tool: TopoDS_Shape): { shape: TopoDS_Shape; pieces: number[][] } {
  const mk = new oc.BRepAlgoAPI_Splitter();
  const args = new oc.NCollection_List_TopoDS_Shape();
  const tools = new oc.NCollection_List_TopoDS_Shape();
  try {
    args.Append(sheet);
    tools.Append(tool);
    mk.SetArguments(args);
    mk.SetTools(tools);
    mk.SetNonDestructive(true);
    mk.Build(range(oc));
    if (!mk.IsDone()) throw new KernelError("failed", "That cut could not be worked out. Try moving the cutting body slightly.");
    const shape = mk.Shape();
    const faces = elements(oc, shape, "face");
    const edges = elements(oc, shape, "edge");
    const number = edgeNumbering(oc, edges);
    const cut = new Set(shapesOfList(oc, mk.SectionEdges()).map((e) => number(e)));
    // Faces joined across every edge the cut did not make.
    const group = faces.map((_f, i) => i);
    const top = (i: number): number => (group[i] === i ? i : (group[i] = top(group[i]!)));
    const first = new Map<number, number>();
    faces.forEach((f, i) => {
      for (const e of elements(oc, f, "edge")) {
        const n = number(e);
        if (n < 0 || cut.has(n)) continue;
        const other = first.get(n);
        if (other === undefined) first.set(n, i);
        else group[top(i)] = top(other);
      }
    });
    const by = new Map<number, number[]>();
    faces.forEach((_f, i) => by.set(top(i), [...(by.get(top(i)) ?? []), i]));
    return { shape, pieces: [...by.values()] };
  } finally {
    for (const x of [mk, args, tools]) x.delete();
  }
}

/**
 * Trim (#877): a surface cut along where `tool` (a surface or a solid) crosses it, with the pieces at the `drop`
 * points taken away. With no points every piece stays, its faces split along the cut, ready to be clicked.
 */
export function trim(oc: OC, sheet: TopoDS_Shape, tool: TopoDS_Shape, drop: V3[] = []): TopoDS_Shape {
  if (!isSurface(oc, sheet)) throw new KernelError("failed", "Trim cuts surfaces. To cut a solid, use Combine or Split body.");
  return guard(oc, "failed", "That cut could not be worked out. Try moving the cutting body slightly.", () => {
    const { shape, pieces } = cutPieces(oc, sheet, tool);
    if (pieces.length < 2)
      throw new KernelError("failed", "The cutting body doesn't cut this surface in two. Move it so it crosses the surface from edge to edge.");
    const faces = elements(oc, shape, "face");
    const gone = new Set<number>();
    for (const at of drop) {
      let best = -1;
      let bestOff = Infinity;
      pieces.forEach((piece, i) => {
        for (const f of piece) {
          const off = distanceTo(oc, at, faces[f]!);
          if (off < bestOff) [best, bestOff] = [i, off];
        }
      });
      if (best >= 0) gone.add(best);
    }
    if (gone.size >= pieces.length) throw new KernelError("failed", "That would trim the whole surface away. Leave at least one piece.");
    const kept = pieces.filter((_p, i) => !gone.has(i)).flat();
    return sew(
      oc,
      kept.map((i) => faces[i]!),
    );
  });
}

/** How an extended surface leaves its edge: carrying on as it curves, straight on at a tangent, or square to it. */
export type ExtendHow = "natural" | "tangent" | "perpendicular";

const add = (a: V3, b: V3, s = 1): V3 => [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s];

/** A surface's point and its two tangents at (u, v). */
function surfaceAt(oc: OC, surf: InstanceType<OC["BRepAdaptor_Surface"]>, u: number, v: number): { p: V3; du: V3; dv: V3 } {
  const p = new oc.gp_Pnt();
  const du = new oc.gp_Vec();
  const dv = new oc.gp_Vec();
  surf.D1(u, v, p, du, dv);
  const out = { p: [p.X(), p.Y(), p.Z()] as V3, du: [du.X(), du.Y(), du.Z()] as V3, dv: [dv.X(), dv.Y(), dv.Z()] as V3 };
  for (const x of [p, du, dv]) x.delete();
  return out;
}

/** A smooth edge through points, or null. */
function curveThrough(oc: OC, points: V3[]): TopoDS_Shape | null {
  const pts = new oc.NCollection_Array1_gp_Pnt(1, points.length);
  try {
    points.forEach((p, i) => pts.SetValue(i + 1, new oc.gp_Pnt(...p)));
    const fit = new oc.GeomAPI_PointsToBSpline(pts, 3, 8, oc.GeomAbs_Shape.GeomAbs_C2, 1e-6);
    if (!fit.IsDone()) return null;
    return new oc.BRepBuilderAPI_MakeEdge(fit.Curve()).Edge();
  } catch {
    return null;
  } finally {
    pts.delete();
  }
}

/** The strip that carries a surface `distance` mm on past one of its open edges. */
function strip(oc: OC, face: TopoDS_Face, edge: TopoDS_Shape, distance: number, how: ExtendHow, angle = 0): TopoDS_Shape | null {
  const [ca, sa] = [Math.cos((angle * Math.PI) / 180), Math.sin((angle * Math.PI) / 180)];
  // The edge as its face walks it: the face is on the left, looking down its normal.
  const own = elements(oc, face, "edge").find((e) => e.IsSame(edge)) ?? edge;
  const back = own.Orientation() === oc.TopAbs_Orientation.TopAbs_REVERSED;
  const turned = face.Orientation() === oc.TopAbs_Orientation.TopAbs_REVERSED;
  const curve = new oc.BRepAdaptor_Curve(oc.TopoDS.Edge(edge));
  const surf = new oc.BRepAdaptor_Surface(face, true);
  const handle = oc.BRep_Tool.Surface(face);
  const flat = surf.GetType() === oc.GeomAbs_SurfaceType.GeomAbs_Plane;
  const N = 24;
  const STEPS = 8;
  const rows: V3[][] = [];
  const outs: V3[] = [];
  try {
    for (let i = 0; i <= N; i++) {
      const t = curve.FirstParameter() + ((curve.LastParameter() - curve.FirstParameter()) * i) / N;
      const p = new oc.gp_Pnt();
      const d = new oc.gp_Vec();
      curve.D1(t, p, d);
      const at: V3 = [p.X(), p.Y(), p.Z()];
      let along = unit([d.X(), d.Y(), d.Z()]);
      if (back) along = [-along[0], -along[1], -along[2]];
      const proj = new oc.GeomAPI_ProjectPointOnSurf(p, handle);
      if (!proj.IsDone() || proj.NbPoints() < 1) return null;
      const r = proj.LowerDistanceParameters();
      let [u, v] = [r.U, r.V];
      for (const x of [p, d, proj]) x.delete();
      let s = surfaceAt(oc, surf, u, v);
      let n = unit(cross(s.du, s.dv));
      if (turned) n = [-n[0], -n[1], -n[2]];
      // Away from the face, in the surface.
      // A ruled strip can lean: from square to the face towards lying along it, or the other way about.
      const flatOut = unit(cross(along, n));
      let out =
        how === "perpendicular"
          ? unit(add([n[0] * ca, n[1] * ca, n[2] * ca], flatOut, sa))
          : unit(add([flatOut[0] * ca, flatOut[1] * ca, flatOut[2] * ca], n, sa));
      outs.push(out);
      const row: V3[] = [at];
      if (how === "natural" && !flat) {
        // Walk the surface itself past its edge, a step at a time, keeping straight on.
        for (let k = 0; k < STEPS; k++) {
          const [a, b, c] = [dot(s.du, s.du), dot(s.du, s.dv), dot(s.dv, s.dv)];
          const det = a * c - b * b;
          if (Math.abs(det) < 1e-18) return null;
          const [x, y] = [dot(out, s.du), dot(out, s.dv)];
          const step = distance / STEPS;
          u += ((x * c - y * b) / det) * step;
          v += ((y * a - x * b) / det) * step;
          const next = surfaceAt(oc, surf, u, v);
          const m = unit(cross(next.du, next.dv));
          const heading: V3 = [next.p[0] - row[row.length - 1]![0], next.p[1] - row[row.length - 1]![1], next.p[2] - row[row.length - 1]![2]];
          out = unit(add(heading, m, -dot(heading, m)));
          s = next;
          row.push(next.p);
        }
      } else row.push(add(at, out, distance));
      rows.push(row);
    }
  } finally {
    curve.delete();
    surf.delete();
  }
  if (how === "natural" && !flat) {
    const grid = new oc.NCollection_Array2_gp_Pnt(1, N + 1, 1, STEPS + 1);
    rows.forEach((row, i) => row.forEach((p, k) => grid.SetValue(i + 1, k + 1, new oc.gp_Pnt(...p))));
    const fit = new oc.GeomAPI_PointsToBSplineSurface(grid, 3, 8, oc.GeomAbs_Shape.GeomAbs_C2, 1e-5);
    try {
      if (!fit.IsDone()) return null;
      const mk = new oc.BRepBuilderAPI_MakeFace(fit.Surface(), 1e-6);
      return mk.IsDone() ? mk.Face() : null;
    } finally {
      grid.delete();
      fit.delete();
    }
  }
  // Straight out: the edge swept along one direction when it has only one, or a ruled strip to where its points land.
  const one = outs.every((o) => dot(o, outs[0]!) > 1 - 1e-12);
  if (one) {
    const o = outs[0]!;
    const vec = new oc.gp_Vec(o[0] * distance, o[1] * distance, o[2] * distance);
    const mk = new oc.BRepPrimAPI_MakePrism(edge, vec, false, true);
    try {
      mk.Build(range(oc));
      return mk.IsDone() ? mk.Shape() : null;
    } finally {
      vec.delete();
      mk.delete();
    }
  }
  // An edge that closes on itself (a rim) is ruled in two halves: one closed strip can twist on the way round.
  if (near(rows[0]![0]!, rows[N]![0]!)) {
    const halves = [rows.slice(0, N / 2 + 1), rows.slice(N / 2)].map((half) => {
      const a = curveThrough(
        oc,
        half.map((r) => r[0]!),
      );
      const b = curveThrough(
        oc,
        half.map((r) => r[1]!),
      );
      return a && b ? ruled(oc, a, b) : null;
    });
    if (halves.some((h) => !h)) return null;
    return sew(
      oc,
      halves.flatMap((h) => elements(oc, h!, "face")),
      1e-3,
    );
  }
  const far = curveThrough(
    oc,
    rows.map((r) => r[1]!),
  );
  return far ? ruled(oc, edge, far) : null;
}

/**
 * Extend (#879): a surface carried `distance` mm on past the open edges picked (numbered as `elements` lists them).
 * `natural` follows the surface's own curve, `tangent` leaves straight, and `perpendicular` turns square to the
 * surface (a negative distance turns the other way).
 */
export function extend(oc: OC, sheet: TopoDS_Shape, edgeIndices: number[], distance: number, how: ExtendHow = "natural"): TopoDS_Shape {
  if (!isSurface(oc, sheet)) throw new KernelError("failed", "Extend grows surfaces. To grow a solid, use Push/Pull.");
  if (!(Math.abs(distance) > 1e-9) || (how !== "perpendicular" && distance < 0)) throw new KernelError("invalid-size", "Extend needs a distance above 0 mm.");
  if (!edgeIndices.length) throw new KernelError("reference-missing", "Pick at least one open edge to extend.");
  const all = elements(oc, sheet, "edge");
  const open = edgeFaces(oc, sheet).filter((e) => e.faces.length === 1);
  const why = `This surface can't be extended ${mm(Math.abs(distance))} from there. Try a smaller distance, or another type.`;
  return guard(oc, "failed", why, () => {
    const strips: TopoDS_Shape[] = [];
    for (const i of [...new Set(edgeIndices)]) {
      const edge = all[i];
      if (!edge) throw new KernelError("reference-missing", "An edge picked to extend is not there any more. Pick it again.");
      const own = open.find((e) => e.edge.IsSame(edge));
      if (!own) throw new KernelError("failed", "Extend works on open edges: the ones where the surface stops.");
      const s = strip(oc, own.faces[0]!, edge, distance, how);
      if (!s) throw new KernelError("failed", why);
      strips.push(...elements(oc, s, "face"));
    }
    const before = openEdges(oc, sheet).length;
    const out = sew(oc, [...elements(oc, sheet, "face"), ...strips], 1e-3);
    // Every strip must have joined on: one that hasn't leaves all four of its edges open.
    if (openEdges(oc, out).length > before + 2 * strips.length) throw new KernelError("failed", why);
    return out;
  });
}

/** A face's wires: its outside and each hole. */
function wiresOf(oc: OC, face: TopoDS_Shape): TopoDS_Shape[] {
  const out: TopoDS_Shape[] = [];
  const ex = new oc.TopExp_Explorer(face, oc.TopAbs_ShapeEnum.TopAbs_WIRE, oc.TopAbs_ShapeEnum.TopAbs_SHAPE);
  for (; ex.More(); ex.Next()) out.push(ex.Current());
  ex.delete();
  return out;
}

/**
 * Untrim (#878): the holes at the picked open edges taken out of their faces, so each face is whole there again. One
 * edge of a hole is enough to find its loop. Only holes inside a face: its outer edge is Extend's to move.
 */
export function untrim(oc: OC, sheet: TopoDS_Shape, edgeIndices: number[]): TopoDS_Shape {
  if (!edgeIndices.length) throw new KernelError("reference-missing", "Pick an edge of the hole to take out.");
  const all = elements(oc, sheet, "edge");
  const picked = [...new Set(edgeIndices)].map((i) => {
    const e = all[i];
    if (!e) throw new KernelError("reference-missing", "An edge picked to untrim is not there any more. Pick it again.");
    return e;
  });
  const open = openEdges(oc, sheet);
  if (picked.some((e) => !open.some((o) => o.IsSame(e)))) throw new KernelError("failed", "Untrim works on open edges: the ones round a hole in a face.");
  return guard(oc, "failed", "That hole could not be taken out of its face.", () => {
    let found = 0;
    const faces = elements(oc, sheet, "face").map((f) => {
      const face = oc.TopoDS.Face(f);
      const wires = wiresOf(oc, f);
      const holds = (w: TopoDS_Shape) => elements(oc, w, "edge").some((e) => picked.some((p) => p.IsSame(e)));
      if (!wires.some(holds)) return f;
      const outer = oc.BRepTools.OuterWire(face);
      if (holds(outer)) throw new KernelError("failed", "That edge is the outside of its face, not a hole in it. Use Extend to move an outside edge.");
      const mk = new oc.BRepBuilderAPI_MakeFace(oc.BRep_Tool.Surface(face), outer, true);
      try {
        for (const w of wires) {
          if (w.IsSame(outer)) continue;
          if (holds(w)) found++;
          else mk.Add(oc.TopoDS.Wire(w));
        }
        if (!mk.IsDone()) throw new KernelError("failed", "That hole could not be taken out of its face.");
        const whole = mk.Face();
        return face.Orientation() === oc.TopAbs_Orientation.TopAbs_REVERSED ? whole.Reversed() : whole;
      } finally {
        mk.delete();
      }
    });
    if (!found) throw new KernelError("failed", "Untrim works on open edges: the ones round a hole in a face.");
    return sew(oc, faces);
  });
}

/**
 * Merge faces (#881): neighbouring faces that lie on the same plane, cylinder or other surface joined into one, and
 * the edges between them taken away. Works on solids and surfaces. `merged` is how many faces fewer there are.
 */
export function mergeFaces(oc: OC, shape: TopoDS_Shape): TopoDS_Shape {
  return guard(oc, "failed", "The faces of this body could not be merged.", () => {
    const unify = new oc.ShapeUpgrade_UnifySameDomain(shape, true, true, false);
    try {
      unify.Build();
      const out = unify.Shape();
      if (!out || out.IsNull()) throw new KernelError("failed", "The faces of this body could not be merged.");
      if (count(oc, out, "face") >= count(oc, shape, "face"))
        throw new KernelError("failed", "No two faces of this body lie on the same surface, so there is nothing to merge.");
      return out;
    } finally {
      unify.delete();
    }
  });
}

/** Which way a ruled strip leaves its edge: square to the face beside it, or carrying on along that face. */
export type RuledHow = "normal" | "tangent";

/**
 * Ruled surface (#872): a straight-sided strip `distance` mm wide out from edges of `source` (numbered as `elements`
 * lists them), on a solid or a surface. `normal` stands square to the face beside each edge, `tangent` carries on along
 * it; `angle` leans the strip from that, in degrees. The strips of edges that meet in line are joined into one surface.
 */
export function ruledFrom(oc: OC, source: TopoDS_Shape, edgeIndices: number[], distance: number, how: RuledHow = "normal", angle = 0): TopoDS_Shape {
  if (!(Math.abs(distance) > 1e-9)) throw new KernelError("invalid-size", "A ruled surface needs a distance. A minus distance goes the other way.");
  if (!edgeIndices.length) throw new KernelError("reference-missing", "Pick at least one edge to rule a surface from.");
  if (!(Math.abs(angle) < 90)) throw new KernelError("invalid-size", "The angle must be between -90° and 90°.");
  const all = elements(oc, source, "edge");
  const sides = edgeFaces(oc, source);
  const why = `A ruled surface ${mm(Math.abs(distance))} wide could not be made from there. Try a smaller distance.`;
  return guard(oc, "failed", why, () => {
    const strips: TopoDS_Shape[] = [];
    for (const i of [...new Set(edgeIndices)]) {
      const edge = all[i];
      if (!edge) throw new KernelError("reference-missing", "An edge picked for the ruled surface is not there any more. Pick it again.");
      const face = sides.find((e) => e.edge.IsSame(edge))?.faces[0];
      if (!face) throw new KernelError("failed", "That edge has no face beside it to rule a surface from.");
      const s = strip(oc, face, edge, distance, how === "normal" ? "perpendicular" : "tangent", angle);
      if (!s) throw new KernelError("failed", why);
      strips.push(...elements(oc, s, "face"));
    }
    return sew(oc, strips, 1e-3);
  });
}

/** Which side of a splitting surface a piece is kept from: the side its normal points to, or the other. */
export type SplitSide = "front" | "back";

/** A splitting surface grown past its open edges by `by`, so it reaches right through what it cuts. */
function reaching(oc: OC, tool: TopoDS_Shape, by: number): TopoDS_Shape {
  const faces = elements(oc, tool, "face");
  if (faces.length === 1) {
    const out = new oc.TopoDS_Face();
    try {
      oc.BRepLib.ExtendFace(oc.TopoDS.Face(faces[0]!), by, true, true, true, true, out);
      if (!out.IsNull()) return out;
    } catch {
      // Grown edge by edge below.
    }
  }
  const all = elements(oc, tool, "edge");
  const free = openEdges(oc, tool).map((e) => all.findIndex((x) => x.IsSame(e)));
  return free.length ? extend(oc, tool, free, by, "natural") : tool;
}

/** A point inside a piece: the middle of its mass, or of its area for a surface. */
function middleOf(oc: OC, piece: TopoDS_Shape, solid: boolean): V3 {
  const props = new oc.GProp_GProps();
  if (solid) oc.BRepGProp.VolumeProperties(piece, props, false, false, false);
  else oc.BRepGProp.SurfaceProperties(piece, props, false, false);
  const c = props.CentreOfMass();
  const out: V3 = [c.X(), c.Y(), c.Z()];
  for (const x of [props, c]) x.delete();
  return out;
}

/** A point on a face: its surface at the middle of the face's own stretch of it. */
function onFace(oc: OC, face: TopoDS_Shape): V3 {
  const surf = new oc.BRepAdaptor_Surface(oc.TopoDS.Face(face), true);
  const p = surf.Value((surf.FirstUParameter() + surf.LastUParameter()) / 2, (surf.FirstVParameter() + surf.LastVParameter()) / 2);
  const out: V3 = [p.X(), p.Y(), p.Z()];
  for (const x of [surf, p]) x.delete();
  return out;
}

/** The splitting surface's normal at the point of it nearest `at`. */
function toolNormal(oc: OC, tool: TopoDS_Shape, at: V3): V3 {
  let face: TopoDS_Shape | null = null;
  let off = Infinity;
  for (const f of elements(oc, tool, "face")) {
    const d = distanceTo(oc, at, f);
    if (d < off) [face, off] = [f, d];
  }
  return face ? normalAt(oc, oc.TopoDS.Face(face), at) : [0, 0, 1];
}

/**
 * Whether a piece cut off by `tool` is on the side the tool's normals point to. It is judged where the piece meets
 * the tool: a solid's cut face looks back at the tool, and a surface leaves its cut edge heading away from it. The
 * middle of the piece would not do: a ring's middle is in its hole.
 */
function inFront(oc: OC, piece: TopoDS_Shape, tool: TopoDS_Shape, solid: boolean): boolean {
  const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const ON = 1e-4;
  if (solid) {
    for (const f of elements(oc, piece, "face")) {
      const at = onFace(oc, f);
      if (distanceTo(oc, at, tool) > ON) continue;
      const d = dot(normalAt(oc, oc.TopoDS.Face(f), at), toolNormal(oc, tool, at));
      if (Math.abs(d) > 0.5) return d < 0;
    }
  } else {
    const { min, max } = boundingBox(oc, piece);
    const step = Math.max(1e-3, Math.hypot(max[0] - min[0], max[1] - min[1], max[2] - min[2]) * 1e-3);
    for (const { edge, faces } of edgeFaces(oc, piece)) {
      if (faces.length !== 1) continue;
      const { at, along } = edgeMiddle(oc, edge);
      if (distanceTo(oc, at, tool) > ON) continue;
      const side = unit(cross(normalAt(oc, faces[0]!, at), along));
      const a = add(at, side, step);
      const b = add(at, side, -step);
      const into = distanceTo(oc, a, faces[0]!) <= distanceTo(oc, b, faces[0]!) ? side : ([-side[0], -side[1], -side[2]] as V3);
      const d = dot(into, toolNormal(oc, tool, at));
      if (Math.abs(d) > 1e-6) return d > 0;
    }
  }
  // Nothing of it touches the tool: go by its middle.
  const mid = middleOf(oc, piece, solid);
  const p = new oc.gp_Pnt(...mid);
  const mkv = new oc.BRepBuilderAPI_MakeVertex(p);
  const dist = new oc.BRepExtrema_DistShapeShape();
  try {
    dist.LoadS1(mkv.Vertex());
    dist.LoadS2(tool);
    dist.Perform(range(oc));
    if (!dist.IsDone() || dist.NbSolution() < 1) return true;
    const q = dist.PointOnShape2(1);
    const near: V3 = [q.X(), q.Y(), q.Z()];
    q.delete();
    return dot([mid[0] - near[0], mid[1] - near[1], mid[2] - near[2]], toolNormal(oc, tool, near)) >= 0;
  } finally {
    for (const x of [p, mkv, dist]) x.delete();
  }
}

/** A flat surface along a plane, big enough to cut right through `shape`. Its normal is the plane's. */
function planeSheet(oc: OC, shape: TopoDS_Shape, plane: Plane): TopoDS_Shape {
  const len = Math.hypot(plane.normal.x, plane.normal.y, plane.normal.z) || 1;
  const n: V3 = [plane.normal.x / len, plane.normal.y / len, plane.normal.z / len];
  // The half in front of the plane is a box standing on it: the face it stands on is the plane.
  for (const f of elements(oc, frontOf(oc, shape, plane), "face")) {
    const m = normalAt(oc, oc.TopoDS.Face(f), middleOf(oc, f, false));
    if (m[0] * n[0] + m[1] * n[1] + m[2] * n[2] < -0.99) return f.Reversed();
  }
  throw new KernelError("failed", "The plane has no direction");
}

/** Split body along a plane, for a surface: the part of `sheet` in front of the plane or behind it. */
export function splitAlong(oc: OC, sheet: TopoDS_Shape, plane: Plane, side: SplitSide): TopoDS_Shape {
  try {
    return splitBy(oc, sheet, planeSheet(oc, sheet, plane), side);
  } catch (e) {
    if (e instanceof KernelError) throw new KernelError("failed", "The plane misses the body, so there is nothing on one side of it");
    throw e;
  }
}

/**
 * Split body with a surface (#882): the part of `shape`, a solid or a surface, on one side of `tool`. The tool must
 * cut right through; with `reach` it is grown past its open edges first, for one that stops short.
 */
export function splitBy(oc: OC, shape: TopoDS_Shape, tool: TopoDS_Shape, side: SplitSide, reach = false): TopoDS_Shape {
  return guard(oc, "failed", "That split could not be worked out. Try moving the surface slightly.", () => {
    const { min, max } = boundingBox(oc, shape);
    const cutter = reach ? reaching(oc, tool, Math.hypot(max[0] - min[0], max[1] - min[1], max[2] - min[2]) + 10) : tool;
    const solid = !isSurface(oc, shape);
    let pieces: TopoDS_Shape[];
    if (solid) {
      const mk = new oc.BRepAlgoAPI_Splitter();
      const args = new oc.NCollection_List_TopoDS_Shape();
      const tools = new oc.NCollection_List_TopoDS_Shape();
      try {
        args.Append(shape);
        tools.Append(cutter);
        mk.SetArguments(args);
        mk.SetTools(tools);
        mk.SetNonDestructive(true);
        mk.Build(range(oc));
        if (!mk.IsDone()) throw new KernelError("failed", "That split could not be worked out. Try moving the surface slightly.");
        pieces = elements(oc, mk.Shape(), "solid");
      } finally {
        for (const x of [mk, args, tools]) x.delete();
      }
    } else {
      const cut = cutPieces(oc, shape, cutter);
      const faces = elements(oc, cut.shape, "face");
      pieces = cut.pieces.map((piece) =>
        sew(
          oc,
          piece.map((i) => faces[i]!),
        ),
      );
    }
    if (pieces.length < 2)
      throw new KernelError(
        "failed",
        reach
          ? "The surface doesn't cut this body in two, even extended. Move it so it crosses the body."
          : "The surface doesn't cut right through this body. Tick Extend the surface, or make it bigger.",
      );
    const kept = pieces.filter((piece) => inFront(oc, piece, cutter, solid) === (side === "front"));
    if (!kept.length) throw new KernelError("failed", "The surface misses the body, so there is nothing on one side of it");
    return kept.length === 1
      ? kept[0]!
      : solid
        ? together(oc, kept)
        : sew(
            oc,
            kept.flatMap((k) => elements(oc, k, "face")),
          );
  });
}

/**
 * Boundary fill (#875): the closed spaces that `walls` (surfaces and solids) enclose between them, each a solid. A box
 * round everything is cut along every wall; the pieces that reach the box's own sides are the outside, and the rest
 * are the cells. BOPAlgo_MakerVolume would do this in one step but is not in the build.
 */
export function cellsBetween(oc: OC, walls: TopoDS_Shape[]): TopoDS_Shape[] {
  if (!walls.length) return [];
  return guard(oc, "failed", "The spaces between these could not be worked out. Try moving one slightly.", () => {
    const min = [Infinity, Infinity, Infinity];
    const max = [-Infinity, -Infinity, -Infinity];
    for (const w of walls) {
      const b = boundingBox(oc, w);
      for (let i = 0; i < 3; i++) {
        min[i] = Math.min(min[i]!, b.min[i]!);
        max[i] = Math.max(max[i]!, b.max[i]!);
      }
    }
    const pad = 10;
    const mkb = new oc.BRepPrimAPI_MakeBox(
      new oc.gp_Pnt(min[0]! - pad, min[1]! - pad, min[2]! - pad),
      new oc.gp_Pnt(max[0]! + pad, max[1]! + pad, max[2]! + pad),
    );
    const mk = new oc.BRepAlgoAPI_Splitter();
    const args = new oc.NCollection_List_TopoDS_Shape();
    const tools = new oc.NCollection_List_TopoDS_Shape();
    try {
      args.Append(mkb.Shape());
      for (const w of walls) tools.Append(w);
      mk.SetArguments(args);
      mk.SetTools(tools);
      mk.SetNonDestructive(true);
      mk.Build(range(oc));
      if (!mk.IsDone()) throw new KernelError("failed", "The spaces between these could not be worked out. Try moving one slightly.");
      return elements(oc, mk.Shape(), "solid").filter((piece) => {
        const b = boundingBox(oc, piece);
        return [0, 1, 2].every((i) => b.min[i]! > min[i]! - pad / 2 && b.max[i]! < max[i]! + pad / 2);
      });
    } finally {
      for (const x of [mkb, mk, args, tools]) x.delete();
    }
  });
}

/**
 * Boundary fill as a body: every cell `walls` enclose, less the ones at the `drop` points (each the cell a point is in
 * or nearest to). The walls stay as they are.
 */
export function boundaryFill(oc: OC, walls: TopoDS_Shape[], drop: V3[] = []): TopoDS_Shape {
  if (walls.length < 2) throw new KernelError("failed", "Pick at least two surfaces or bodies that close off a space between them.");
  const cells = cellsBetween(oc, walls);
  if (!cells.length) throw new KernelError("failed", "These don't close off a space. Extend or move them until they meet all the way round.");
  const gone = new Set<number>();
  for (const at of drop) {
    let best = -1;
    let off = Infinity;
    cells.forEach((c, i) => {
      const d = distanceTo(oc, at, c);
      if (d < off) [best, off] = [i, d];
    });
    if (best >= 0) gone.add(best);
  }
  const kept = cells.filter((_c, i) => !gone.has(i));
  if (!kept.length) throw new KernelError("failed", "That would leave no cell filled. Keep at least one.");
  return kept.length === 1 ? kept[0]! : together(oc, kept);
}

/**
 * Delete face with healing (#884): the faces go and their neighbours grow to close the gap, as when a fillet, a
 * chamfer, a boss or a pocket is taken off. BRepAlgoAPI_Defeaturing would do it but is not in the build, so the
 * neighbours are carried on past their edges and the closed space they and the rest of the body make is the result
 * (the way Boundary fill finds its cells).
 */
export function deleteFaces(oc: OC, solid: TopoDS_Shape, faceIndices: number[]): TopoDS_Shape {
  const NO = "The faces round these can't close the gap. Delete more of the feature's faces, or choose Fill or Open.";
  if (isSurface(oc, solid)) throw new KernelError("failed", "Healing needs a solid. Untick Heal to take faces off a surface.");
  const faces = elements(oc, solid, "face");
  const gone = new Set(faceIndices.filter((i) => i >= 0 && i < faces.length));
  if (!gone.size) throw new KernelError("failed", "Pick at least one face to delete.");
  if (gone.size >= faces.length) throw new KernelError("failed", "That would delete every face. Leave some of the body.");
  return healed(oc, solid, gone, [], NO);
}

/**
 * Replace face (#884): the picked faces of a solid give way to `tool`, a surface, and the faces beside them grow or
 * are cut back to meet it, so the body ends on the surface there. The surface has to reach right across those faces;
 * with `reach` it is carried on past its own edges first. The surface itself stays as it is.
 */
export function replaceFaces(oc: OC, solid: TopoDS_Shape, faceIndices: number[], tool: TopoDS_Shape, reach = false): TopoDS_Shape {
  const NO = reach
    ? "The surface can't take the place of these faces. It has to cross every face round them."
    : "The surface doesn't reach across the faces round these. Tick Extend the surface, or pick a bigger one.";
  if (isSurface(oc, solid)) throw new KernelError("failed", "Replace face needs a solid. Stitch or thicken the surface first.");
  const faces = elements(oc, solid, "face");
  const gone = new Set(faceIndices.filter((i) => i >= 0 && i < faces.length));
  if (!gone.size) throw new KernelError("failed", "Pick at least one face to replace.");
  if (gone.size >= faces.length) throw new KernelError("failed", "That would replace every face. Leave some of the body.");
  const walls = elements(oc, tool, "face");
  if (!walls.length) throw new KernelError("failed", "Pick a surface to put in the faces' place.");
  if (!reach) return healed(oc, solid, gone, walls, NO);
  const size = boundingBox(oc, solid);
  const far = Math.hypot(size.max[0] - size.min[0], size.max[1] - size.min[1], size.max[2] - size.min[2]);
  return guard(oc, "failed", NO, () =>
    healed(
      oc,
      solid,
      gone,
      walls.map((w) => {
        const out = new oc.TopoDS_Face();
        try {
          oc.BRepLib.ExtendFace(oc.TopoDS.Face(w), far, true, true, true, true, out);
          return out.IsNull() ? w : out;
        } catch {
          return w;
        }
      }),
      NO,
    ),
  );
}

/**
 * A solid with the `gone` faces taken off and the gap closed: the faces beside them are carried on over their own
 * surfaces, and with `extra` walls (Replace face) the body is closed by those too. `NO` is what to say when it can't.
 */
function healed(oc: OC, solid: TopoDS_Shape, gone: Set<number>, extra: TopoDS_Shape[], NO: string): TopoDS_Shape {
  const faces = elements(oc, solid, "face");
  return guard(oc, "failed", NO, () => {
    // The faces that share an edge with a deleted one and stay.
    const beside = new Set<number>();
    for (const { faces: pair } of edgeFaces(oc, solid)) {
      const ids = pair.map((f) => faces.findIndex((x) => x.IsSame(f)));
      if (ids.some((i) => gone.has(i))) for (const i of ids) if (!gone.has(i)) beside.add(i);
    }
    const kept = faces.filter((_f, i) => !gone.has(i));
    const before = boundingBox(oc, solid);
    const reach = Math.hypot(before.max[0] - before.min[0], before.max[1] - before.min[1], before.max[2] - before.min[2]);
    const grown: TopoDS_Shape[] = [];
    for (const i of beside) {
      const out = new oc.TopoDS_Face();
      try {
        oc.BRepLib.ExtendFace(oc.TopoDS.Face(faces[i]!), reach, true, true, true, true, out);
        if (!out.IsNull()) grown.push(out);
      } catch {
        // A face that can't be carried on is left as it is.
      }
    }
    const cells = cellsBetween(oc, [sew(oc, kept), ...grown, ...extra]);
    if (!cells.length) throw new KernelError("failed", NO);
    // The body is the cells that hold what was there before: a cell with no part of the old body in it is a pocket
    // the grown faces happened to close off outside.
    const was = volume(oc, solid);
    const inside = cells.filter((c) => {
      try {
        const both = boolean(oc, "intersect", c, [solid]);
        return volume(oc, both) > 1e-6 * was;
      } catch {
        return false;
      }
    });
    if (!inside.length) throw new KernelError("failed", NO);
    let out = inside[0]!;
    if (inside.length > 1) out = boolean(oc, "join", out, inside.slice(1));
    try {
      out = mergeFaces(oc, out);
    } catch {
      // Nothing to merge.
    }
    if (!valid(oc, out) || count(oc, out, "solid") !== 1) throw new KernelError("failed", NO);
    // Every corner of the faces that stay must still be on the body. A grown face can close off a space of its own (a
    // fillet's face carried right round makes a cylinder), which is not the body healed.
    // A replaced face may cut the faces beside it back, so there the check is on the faces further off.
    const skin = elements(oc, out, "shell");
    const sure = extra.length ? faces.filter((_f, i) => !gone.has(i) && !beside.has(i)) : kept;
    for (const v of sure.length ? elements(oc, sew(oc, sure), "vertex") : []) {
      const p = oc.BRep_Tool.Pnt(oc.TopoDS.Vertex(v));
      const at: V3 = [p.X(), p.Y(), p.Z()];
      p.delete();
      if (Math.min(...skin.map((sh) => distanceTo(oc, at, sh))) > 1e-4) throw new KernelError("failed", NO);
    }
    return out;
  });
}
