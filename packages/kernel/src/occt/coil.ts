import type { TopoDS_Shape } from "replicad-opencascadejs";
import type { OC } from "./oc";
import { KernelError } from "../errors";
import { coilPoint, coilProblem, type CoilSpec } from "../coil";
import { guard } from "./shapes";

/** Points on the centre line for each turn: enough that the fitted curve stays within a micron of a true helix. */
const PER_TURN = 48;

/**
 * Coil (#1073): the section, standing on the plane through the axis, carried round and up the axis. The sweep keeps the
 * section's plane through the axis all the way (its binormal held on the axis), as Fusion's Coil does.
 */
export function coilOf(oc: OC, spec: CoilSpec): TopoDS_Shape {
  const why = coilProblem(spec);
  if (why) throw new KernelError("invalid-size", why);
  const n = Math.max(8, Math.ceil(spec.turns * PER_TURN));
  return guard(oc, "failed", "The coil could not be made. Try fewer turns or a smaller section.", () => {
    const pts = new oc.NCollection_Array1_gp_Pnt(1, n + 1);
    for (let k = 0; k <= n; k++) pts.SetValue(k + 1, new oc.gp_Pnt(...coilPoint(spec, k / n)));
    const fit = new oc.GeomAPI_PointsToBSpline(pts, 3, 8, oc.GeomAbs_Shape.GeomAbs_C2, 1e-6);
    if (!fit.IsDone()) throw new KernelError("failed", "The coil could not be made.");
    const spine = new oc.BRepBuilderAPI_MakeWire(new oc.BRepBuilderAPI_MakeEdge(fit.Curve()).Edge()).Wire();
    const { origin: o, x, normal: nz } = spec.frame;
    const start = coilPoint(spec, 0);
    // The section's plane holds the axis and the start point: its normal is the axis × the way out.
    const out = new oc.gp_Dir(x[0]!, x[1]!, x[2]!);
    const up = new oc.gp_Dir(nz[0]!, nz[1]!, nz[2]!);
    const across = up.Crossed(out);
    let section: TopoDS_Shape;
    if (spec.section === "circle") {
      const circ = new oc.gp_Circ(new oc.gp_Ax2(new oc.gp_Pnt(...start), across, out), spec.size / 2);
      section = new oc.BRepBuilderAPI_MakeWire(new oc.BRepBuilderAPI_MakeEdge(circ).Edge()).Wire();
    } else {
      const h = spec.size / 2;
      const at = (u: number, v: number) =>
        new oc.gp_Pnt(start[0] + u * x[0]! + v * nz[0]!, start[1] + u * x[1]! + v * nz[1]!, start[2] + u * x[2]! + v * nz[2]!);
      const c = [at(-h, -h), at(h, -h), at(h, h), at(-h, h)];
      const mk = new oc.BRepBuilderAPI_MakeWire();
      for (let k = 0; k < 4; k++) mk.Add(new oc.BRepBuilderAPI_MakeEdge(c[k]!, c[(k + 1) % 4]!).Edge());
      section = mk.Wire();
    }
    void o;
    const mk = new oc.BRepOffsetAPI_MakePipeShell(spine);
    mk.SetMode(up);
    mk.Add(section, false, false);
    mk.Build();
    if (!mk.IsDone() || !mk.MakeSolid()) throw new KernelError("failed", "The coil could not be made.");
    return mk.Shape();
  });
}
