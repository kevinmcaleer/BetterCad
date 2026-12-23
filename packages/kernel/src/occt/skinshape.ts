import type { TopoDS_Shape } from "replicad-opencascadejs";
import { KernelError } from "../errors";
import type { Skin } from "../mesh/skin";
import type { OC } from "./oc";
import { guard } from "./shapes";

/**
 * The most faces a mesh may have to be built as an OpenCascade body. Past about 60,000 one-triangle faces the engine
 * runs out of memory (measured, #854); half of that leaves room for the step that asked for the body.
 */
export const SKIN_FACE_LIMIT = 30_000;

/**
 * The OpenCascade body of a mesh held as triangles (#854): one flat face per face of the skin, in the skin's order,
 * with the skin's edges and corners shared between them, so nothing has to be sewn and every face, edge and corner
 * keeps the number the skin gave it. A closed skin becomes a solid; anything else a shell.
 *
 * Throws when the mesh is too big for the engine. Mesh tools work on the triangles and never need this.
 */
export function skinShape(oc: OC, skin: Skin): { shape: TopoDS_Shape; open: boolean } {
  const faces = skin.rims.length;
  if (faces > SKIN_FACE_LIMIT)
    throw new KernelError(
      "failed",
      `This mesh has ${faces.toLocaleString("en-GB")} faces, too many for this tool. Reduce it first: Reduce is in the Surface tab's Mesh group.`,
    );
  return guard(oc, "failed", "This mesh could not be made into a body.", () => {
    const c = skin.corners;
    // A corner of the body per numbered corner of the skin; any other corner an edge needs is made as it comes.
    const made = new Map<number, unknown>();
    const vertex = (corner: number) => {
      let v = made.get(corner);
      if (!v) {
        const p = new oc.gp_Pnt(c[corner * 3]!, c[corner * 3 + 1]!, c[corner * 3 + 2]!);
        const mv = new oc.BRepBuilderAPI_MakeVertex(p);
        v = mv.Vertex();
        made.set(corner, v);
        p.delete();
        mv.delete();
      }
      return v as ConstructorParameters<OC["BRepBuilderAPI_MakeEdge"]>[0];
    };
    for (const corner of skin.vertexCorners) vertex(corner);
    const edges: unknown[] = [];
    const edge = (e: number) => {
      let made = edges[e];
      if (!made) {
        const me = new (oc.BRepBuilderAPI_MakeEdge as unknown as new (a: unknown, b: unknown) => { Edge(): unknown; delete(): void })(
          vertex(skin.edgeEnds[e * 2]!),
          vertex(skin.edgeEnds[e * 2 + 1]!),
        );
        made = me.Edge();
        edges[e] = made;
        me.delete();
      }
      return made as { Reversed(): TopoDS_Shape };
    };
    const builder = new oc.TopoDS_Builder();
    // A shell per skin, in the skins' order.
    const shells: InstanceType<OC["TopoDS_Shell"]>[] = [];
    const uneven: ReturnType<InstanceType<OC["BRepBuilderAPI_MakeFace"]>["Face"]>[] = [];
    for (let f = 0; f < faces; f++) {
      let shell = shells[skin.faceShell[f]!];
      if (!shell) {
        shell = new oc.TopoDS_Shell();
        builder.MakeShell(shell);
        shells[skin.faceShell[f]!] = shell;
      }
      const wires = skin.rims[f]!.map((loop) => {
        const mw = new oc.BRepBuilderAPI_MakeWire();
        for (const r of loop) {
          const e = r >= 0 ? edge(r) : oc.TopoDS.Edge(edge(-r - 1).Reversed());
          mw.Add(e as never);
        }
        const w = mw.Wire();
        mw.delete();
        return w;
      });
      if (!wires.length) continue;
      // The face's plane, through a corner of its first edge, facing out of the body.
      const first = skin.rims[f]![0]![0]!;
      const at = skin.edgeEnds[(first >= 0 ? first : -first - 1) * 2]!;
      const p = new oc.gp_Pnt(c[at * 3]!, c[at * 3 + 1]!, c[at * 3 + 2]!);
      const d = new oc.gp_Dir(skin.normals[f * 3]!, skin.normals[f * 3 + 1]!, skin.normals[f * 3 + 2]!);
      const plane = new oc.gp_Pln(p, d);
      const mf = new oc.BRepBuilderAPI_MakeFace(plane, wires[0]!, true);
      for (const hole of wires.slice(1)) mf.Add(hole);
      if (!mf.IsDone()) throw new KernelError("failed", "This mesh could not be made into a body.");
      const face = mf.Face();
      // A flat run of triangles is only as flat as the file's numbers: a corner can sit a ten-millionth of a millimetre
      // off its face's plane, which OpenCascade calls invalid until the corner's tolerance is made to cover it.
      const n = skin.normals;
      let off = 0;
      for (const loop of skin.rims[f]!)
        for (const r of loop)
          for (let end = 0; end < 2; end++) {
            const q = skin.edgeEnds[(r >= 0 ? r : -r - 1) * 2 + end]! * 3;
            off = Math.max(
              off,
              Math.abs((c[q]! - c[at * 3]!) * n[f * 3]! + (c[q + 1]! - c[at * 3 + 1]!) * n[f * 3 + 1]! + (c[q + 2]! - c[at * 3 + 2]!) * n[f * 3 + 2]!),
            );
          }
      if (off > 1e-9) uneven.push(face);
      builder.Add(shell, face);
      for (const x of [p, d, plane, mf]) x.delete();
    }
    const skins = shells.filter(Boolean);
    // A flat run of triangles is only as flat as the file's numbers: a corner can sit a ten-millionth of a millimetre
    // off its face's plane, which OpenCascade calls invalid until the tolerances of its edges and corners cover it.
    for (const s of skins) {
      oc.BRepLib.SameParameter(s, 1e-7, true);
      oc.BRepLib.UpdateTolerances(s, true);
    }
    // That leaves a few corners just short; each face still out is put right by itself, and again if a neighbour's
    // fix undid it.
    for (let pass = 0, left = uneven; pass < 4 && left.length; pass++) {
      left = left.filter((face) => {
        const check = new oc.BRepCheck_Analyzer(face, true, false);
        const ok = check.IsValid();
        check.delete();
        if (ok) return false;
        const ex = new oc.TopExp_Explorer(face, oc.TopAbs_ShapeEnum.TopAbs_WIRE as never, oc.TopAbs_ShapeEnum.TopAbs_SHAPE as never);
        for (; ex.More(); ex.Next()) {
          const fix = new oc.ShapeFix_Wire(oc.TopoDS.Wire(ex.Current()), face, 1e-7);
          fix.FixEdgeCurves();
          fix.delete();
        }
        ex.delete();
        return true;
      });
    }
    const outer = [...skin.hollow.keys()].filter((k) => !skin.hollow[k]);
    if (skin.closed && skins.length > 1 && outer.length === 1 && skins.length === skin.shells) {
      // One skin with hollows in it: a solid bounded by all of them.
      const fix = new oc.ShapeFix_Solid();
      const solid = fix.SolidFromShell(shells[outer[0]!]!);
      fix.delete();
      for (let k = 0; k < skin.shells; k++) if (skin.hollow[k]) builder.Add(solid, shells[k]!);
      builder.delete();
      return { shape: solid, open: false };
    }
    if (skins.length !== 1) {
      // Several skins, closed or not: kept side by side, as sewing left them.
      const all = new oc.TopoDS_Compound();
      builder.MakeCompound(all);
      for (const s of skins) builder.Add(all, s);
      builder.delete();
      return { shape: all, open: true };
    }
    builder.delete();
    if (!skin.closed) return { shape: skins[0]!, open: true };
    const fix = new oc.ShapeFix_Solid();
    const solid = fix.SolidFromShell(skins[0]!);
    fix.delete();
    return { shape: solid, open: false };
  });
}
