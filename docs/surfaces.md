# Surfaces

A surface is a body with no inside: faces joined at their edges, with nothing between them. The Surface tab holds the tools that make and change them (epic #842). A solid is still what you print; a surface is how you get there when pushing and pulling solids won't make the shape, or when a file you were given has gaps.

## What's there now

| Tool | What it does | Where |
| --- | --- | --- |
| Offset surface | Copies the faces you click as a surface. 0 mm copies them where they are; a distance puts the copy that far outside them, a minus distance inside. Faces that meet at a corner stay joined, mitred. | Surface tab, Create |
| Extrude and Revolve, Make: Surface | For a new body, makes only the walls the shape sweeps, with no flat ends. | Model tab, in the Extrude and Revolve panels |
| Patch | Fills a gap with a new surface. One click on an open edge finds the whole loop round the gap. A flat loop gets a flat face, any other a smooth one through its edges; Tangent leaves each edge in line with the face beside it. | Surface tab, Create |
| Thicken | Gives a surface a wall: Out (the side it faces), In, or Both. The result is a solid. | Surface tab, Modify |

| Stitch | Joins surfaces whose edges meet within a tolerance (0.01 mm unless you change it) into one body. With no edge left open the result is a solid. | Surface tab, Modify |
| Unstitch | Takes the faces you click off their body as a surface of their own, leaving the body open where they were. | Surface tab, Modify |

To close a hole in a surface: Patch it, then Stitch the patch to the body. To open a solid up, change one face and close it again: Unstitch the face, make its replacement, Stitch.

All are timeline steps. Double-click Offset surface, Thicken or Patch to change its settings; a Stitch or Unstitch is deleted and made again. The surface follows the body its faces came from when an earlier step changes that body, and stays put when the body is moved later.

A surface shows from both sides. Until it is thickened it has no volume and can't be combined, shelled, drilled, filleted or pushed and pulled: each of those says so and points at Thicken.

## How it's built

- A surface body is a part with `sheet` (`SheetSpec` in `packages/kernel/src/document.ts`): the body and faces it was taken from, by number and by name (#47), the offset, and where the source stood when it was made. The `surface` feature makes one; `thicken` is a body op like Shell.
- `packages/kernel/src/occt/surfaces.ts` holds the geometry: `sheetOf` (copy and offset), `thicken`, `patch`, `stitch`, `withoutFaces`, `isSurface` and `openEdges`.
- Patch and Unstitch are `surface` features with `how` set; Unstitch also puts an `unface` op on the body it opens. Stitch is a `combine` feature whose tools have `op: "stitch"`, so the joined surfaces are used up the way Combine uses its tools.
- The built mesh of a surface carries `open: true`, which is how the view knows to draw both sides and how the app tells a surface from a solid.
- `web/src/surface/` is one chunk for all the tools, loaded the first time one is picked. The tab's name and each tool's icon and command are all that load with the app.

## What the engine can and can't do (#851)

The shipped OpenCascade build (replicad-opencascadejs 1.2.1) was tried for every tool in the epic.

- Works: sewing faces into a shell, filling a boundary (patch), ruled and lofted sheets, sweeps as shells, splitting faces with a tool, sections, offsetting a shell, thickening, and checking a shape's validity.
- Thicken needs two routes. OpenCascade's simple thick solid is right for one face or for faces that run smoothly into each other, and wrong on a creased shell (it leaves the corners unmitred or turns the solid inside out). Offsetting by intersection mitres a creased shell correctly, but can blow up on smooth runs. So smooth sheets take the simple route and creased ones are offset by intersection, walled with ruled faces round the open edges and sewn solid.
- Missing from the build: whole-shape healing (`ShapeFix_Shape`, `ShapeFix_Shell`, `ShapeFix_Wireframe`), free-boundary analysis (`ShapeAnalysis_FreeBounds`), defeaturing, self-intersection checks (`BOPAlgo_CheckerSI`, `BRepExtrema_SelfIntersection`), curvature at a point (`BRepLProp_SLProps`) and projection of curves onto faces. Open edges are found by counting how many faces share each edge instead. Check and repair (phase 2) needs either the trimmed custom build (#43) with these added, or its own TypeScript for the mesh side.

## Not built yet

The rest of epic #842, in the order chosen for it: Sweep and Loft as surfaces, open sketch curves as profiles, Ruled, Boundary fill; Trim, Untrim, Extend and the other Modify tools; then check and repair, mesh editing, mesh to surfaces, analysis and file formats. Patch has no guide curves or curvature continuity yet, Stitch does not show which edges will join before OK, and Unstitch takes picked faces only, not a whole body at once. Open edges are not yet drawn in their own colour (#856), and the mock-up session with a person (#852) has not been run.
