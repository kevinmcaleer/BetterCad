# Surfaces

A surface is a body with no inside: faces joined at their edges, with nothing between them. The Surface tab holds the tools that make and change them (epic #842). A solid is still what you print; a surface is how you get there when pushing and pulling solids won't make the shape, or when a file you were given has gaps.

## What's there now

| Tool | What it does | Where |
| --- | --- | --- |
| Offset surface | Copies the faces you click as a surface. 0 mm copies them where they are; a distance puts the copy that far outside them, a minus distance inside. Faces that meet at a corner stay joined, mitred. | Surface tab, Create |
| Extrude, Revolve, Sweep and Loft | The Model tab's tools, started from here to make only the walls the shape sweeps, with no flat ends. The panel gains a choice between a solid and a surface. Sweep and Loft are in the Create drop-down. | Surface tab, Create |
| Ruled surface | A straight strip out from the edges you click, on a solid or a surface: Square to the face beside each edge, or Along it, leaning by an angle. A minus distance goes the other way. | Surface tab, Create |
| Patch | Fills a gap with a new surface. One click on an open edge finds the whole loop round the gap. A flat loop gets a flat face, any other a smooth one through its edges; Tangent leaves each edge in line with the face beside it. | Surface tab, Create |
| Thicken | Gives a surface a wall: Out (the side it faces), In, or Both. The result is a solid. | Surface tab, Modify |

| Trim | Cuts a surface where another body crosses it, then removes the pieces you click. Click the surface, the body that cuts it (a surface or a solid, which stays as it is), then each piece to remove. | Surface tab, Modify |
| Untrim | Takes a hole out of a face, so the face is whole there again. Click one edge of the hole. | Surface tab, Modify |
| Merge faces | Joins faces side by side on the same plane, cylinder or other surface into one, on a solid or a surface. | Surface tab, Modify |
| Delete face | Takes faces off a body and closes the gap by growing the faces beside them, so a fillet, a chamfer, a boss or a hole goes and the body stays solid. Click every face of the feature. Gap says what happens where they were: Heal grows the faces beside them, Fill covers the gap with a flat patch (a fan of triangles where its rim is not flat), Open leaves the body open there, as a surface. On a mesh it starts on Fill, since a mesh's faces can't grow: that is erase and fill (#891), the way to take a bump or a logo off an STL. A gap that runs into a hole the body already had is filled with it; other holes stay. | Surface tab, Modify |
| Replace face | Ends a solid on a surface in place of the faces you pick: the faces beside them grow or are cut back to meet it. Click the faces, then the surface, which stays as it is. Extend the surface carries it on past its own edges when it does not reach right across. | Surface tab, Modify |
| Boundary fill | Makes a solid of each space that surfaces and bodies close off between them. Click the walls round the space, two or more, surfaces or solids; they stay as they are. | Surface tab, Create |
| Split body | Splits a solid or a surface in two along a surface, as well as along a plane or flat face. Click the body, then the surface; the surface stays. Extend the surface carries it on past its edges for the split when it stops short. Front is the side the surface faces. | Surface tab, Modify (and Model tab, Modify) |
| Extend | Carries a surface on past the open edges you click, by a distance. Natural follows the surface's own curve, Tangent leaves in a straight line, Square turns square to the surface (a minus distance turns the other way). | Surface tab, Modify |
| Stitch | Joins surfaces whose edges meet within a tolerance (0.01 mm unless you change it) into one body. With no edge left open the result is a solid. | Surface tab, Modify |
| Unstitch | Takes the faces you click off their body as a surface of their own, leaving the body open where they were. | Surface tab, Modify |

To close a hole in a surface: Patch it, then Stitch the patch to the body. To open a solid up, change one face and close it again: Unstitch the face, make its replacement, Stitch.

All are timeline steps. Double-click Offset surface, Thicken, Patch or Extend to change its settings; a Stitch, Unstitch or Trim is deleted and made again. The surface follows the body its faces came from when an earlier step changes that body, and stays put when the body is moved later.

A surface shows from both sides. Until it is thickened it has no volume and can't be combined, shelled, drilled or pushed and pulled: each of those says so and points at Thicken. Fillet and Chamfer do work on a surface, on any edge two of its faces share; an open edge is turned away with the reason.

## Check geometry

Check geometry, on the Surface tab under Check and on the Inspect tab, says what is wrong with a body's skin and changes nothing. Click a body. Three quick answers come first: is it closed, do its faces agree which way is out, and does it hold a volume. Then each kind of problem found, in plain words with a count; every one is drawn on the model, and clicking a row takes the view to it, then to the next place each time.

The check also comes to you (#869). Importing a file with gaps says so and names Check geometry. Exporting to STL or 3MF warns when a body has gaps (a surface, or a mesh that holds no solid), with a Check geometry button that opens the card on that body; you can still export. Not built: a problem count in the import notice, a warning for a body that is inside out (importing already turns those the right way), and Geometry listed in the Inspect tab's Print group. On the ribbon it sits in the Inspect tab's Print group beside Overhangs and Thin walls, since gaps stop a print as surely. Combine refuses a mesh with gaps and says that Check geometry finds them and offers the fix.

| It finds | Which is |
| --- | --- |
| Holes | Runs of open edges, each a hole with the length of its rim |
| Faces pointing inwards | Triangles wound the other way from their neighbours (flipped normals) |
| Inside out | A closed skin with every face pointing inwards; a hollow inside another skin is left alone |
| Edges shared by too many faces | Edges where three or more triangles meet |
| Pinched corners | Corners where two fans of triangles touch at a point |
| Flat triangles | Triangles with no area |
| Repeated triangles | The same three corners more than once |
| Loose bits | Separate skins under 2% of the part's size |

Every body is read from the mesh it is drawn with, so the list is what is wrong with the body now. Importing an STL or 3MF sews its triangles, which turns flipped triangles and an inside-out skin the right way; for an import no step has changed the file is read too, and the card says what importing already put right. A triangle in the file twice, or one with no area, is left out as the file is sewn (`meshSolid`), because either one leaves a skin with no gaps that is not a solid; the card says how many were left out. An import with no gaps that still is not one solid is flagged (`unsewn` on the report). The checks are plain TypeScript in `packages/kernel/src/check/mesh.ts` (`checkMesh`), run in the kernel worker through the `check` call (`ModelBuilder.checkGeometry`), and the card is `web/src/check/`, loaded when it is first opened.

### Close holes

Close holes (Surface tab, Check) fills every hole of the body you click: a surface, or an import with gaps. A hole whose rim lies in a plane gets one flat face; any other gets flat triangles from the middle of the rim to each edge. When no hole is left the body becomes a solid. It is a timeline step (`closeHoles` finish step, `closeHoles` in `packages/kernel/src/occt/surfaces.ts`), so deleting it opens the body again. The kernel takes a biggest hole size to close; the panel does not offer it yet. Not built: a smooth fill that follows the curve of the mesh, bridging two rims, picking single holes, and a face group for the fill (#864).

The card offers each repair it has beside the problems it found: Close holes where there are holes, Remove loose bits where there are loose bits. Each is one click, recorded as a timeline step, and the card checks the body again straight away.

A repaired import can go on to Recognise features (`docs/mesh-to-cad.md`), which reads the body the repairs left.

### Remove loose bits

Takes away the separate skins the check counts as loose: under 2% of the body's size across, and not the biggest. An import with a speck beside it comes in as a surface, because it is more than one skin; with the speck gone it becomes a solid. It is the `removeLoose` finish step (`removeLoose` in `packages/kernel/src/occt/surfaces.ts`) and is reached only from the card. Not built: a size setting, keeping the bits as bodies of their own, and welding corners that nearly meet (#865).

Not built yet: triangles that cross each other (overlaps), normals stored in the file that disagree with the winding, the checks that only exact bodies need (#860), progress and cancel on a very large mesh, and most repairs (#863 onwards). The problems are drawn in the danger and warn colours for now; their own tokens and patterns are #862.

## Mesh tools

A mesh comes in as its triangles, so a big one is on screen and measured in seconds. Combine works on the triangles too when the mesh is the body you keep (the first one you click): join, cut or intersect it with another mesh or a solid, at any size. Split body along a plane does too, and a mesh exports to STL or 3MF as its own triangles. Tools that need a solid's faces (Fillet, Recognise features, Close holes, splitting along a surface, STEP export) work on a mesh of up to about 30,000 faces; on a bigger one they ask you to use Reduce first.

The Mesh group on the Surface tab holds the tools that work on a body as triangles: an imported STL or 3MF, or any body after Tessellate.

| Tool | What it does |
| --- | --- |
| Tessellate | Turns a solid or surface into a mesh of flat triangles that stay within a distance you set of its shape (0.1 mm unless you say). After it, Smooth and Reduce work on the body. The mesh follows the body when earlier steps change. |
| Reduce | Thins a mesh (an imported STL or 3MF, or a body after Tessellate) to a share of its triangles (50% unless you say) in the same shape, so a heavy mesh is lighter to work with. Open edges stay where they are. |
| Smooth | Evens out bumps and layer lines on an imported STL or 3MF without shrinking it. Strength 1% to 100% (50% unless you say). The triangles stay the same in number; sharp corners soften too. Open edges stay where they are. |
| Weld | Makes corners within a distance of each other one corner (0.01 mm unless you say), so seams that almost meet close and the mesh can become a solid. Nothing moves further than the distance. Check geometry offers it as Weld seams when it finds holes in a mesh. |
| Remesh | Rebuilds the mesh in even triangles with edges about the length you set (2 mm unless you say, 0.1 to 50 mm): long thin triangles go. Sharp edges (a turn of more than 30°) and open edges keep their line. Refuses a length that would make more than 50,000 triangles. |
| Scale | Makes the mesh bigger or smaller by one factor, 1% to 10,000%. STL carries no units: 2540% turns a part drawn in inches into millimetres. The mesh grows from the middle of its base. |
| Separate | Makes a body for each piece of a body that touches no other piece: a download that is several parts in one file. It counts the pieces first; the biggest keeps the name and the others are named after it. Works on any body, not only meshes. |
| Split body | The same tool as on the Model tab. On an imported mesh it cuts along a plane or a surface: a closed mesh gives solids with the cut filled flat, and a mesh with gaps is cut too and stays open, for Close holes to fill. |

Reduce and Smooth are mesh steps. On an import that has had only mesh steps they work on the file's triangles before they are sewn, which is exact and quick. Anywhere else (after a repair or a Split, or on a tessellated body) they read the triangles the body is made of at that point, so they can come at any place on the timeline. This is the start of meshes that keep their triangles (#854).

Tessellate is the `tessellate` finish step (`size` is the distance in mm, 0.01 to 5): the body's triangles from `triangles()` with a loose bound on the turn between points, so the distance is what sets how fine it is, snapped to 0.0001 mm so shared corners are one corner, and sewn by `meshSolid`. It needs no mesh tools. The panel is `web/src/mesh/TessellateTool.tsx`. Not built: a bound on the angle, the triangle count before OK, and face groups from the solid's faces (#896).

Reduce is the `reduce` finish step (`size` is the percentage kept). The thinning is meshoptimizer's simplifier (MIT), in `packages/kernel/src/mesh/reduce.ts`: a chunk the kernel worker loads the first time a model has a mesh step, and hands to `ModelBuilder.meshTools`. The panel is `web/src/mesh/ReduceTool.tsx`, loaded when first opened. Not built: a target count or a largest deviation in mm, showing the distance moved, a picked area, a preview, and the triangle counts before and after (#888).

Scale is the `scale` finish step (`size` is the percentage), a mesh step in `packages/kernel/src/mesh/scale.ts`; the panel is `web/src/mesh/ScaleTool.tsx`. Not built: scaling per axis or about a picked point, laying a picked flat area on the floor (the Print panel's orientation suggestions do that for the whole part), a one-click offer to scale when an import looks like inches (an STL under 10 mm across gets a note at import that names Scale and where it is; #160), and scaling bodies that are not meshes.

Remesh is the `remesh` finish step (`size` is the edge length in mm), a mesh step: `packages/kernel/src/mesh/remesh.ts` splits edges longer than 4/3 of the length, closes up ones shorter than 4/5, swaps edges to even out how many meet at a corner, and slides corners along the skin, four rounds. Corners on sharp edges and open rims are split along their line but never closed up or slid. The slid corners are not put back onto the old skin, so a curved mesh changes a little (a 10 mm ball rebuilt at 2 mm keeps its volume within 5%). The limit of 50,000 triangles is there because sewing is slow: 100,000 took over three minutes when measured. The panel is `web/src/mesh/RemeshTool.tsx`. Not built: finer where the shape curves, a picked area only, face group borders (#889).

Weld is the `weld` finish step (`size` is the distance in mm, 0.001 to 5), a mesh step: `packages/kernel/src/mesh/weld.ts` keeps the first corner met in a place and moves later ones within the distance onto it, then leaves out triangles that end with two corners together. Importing sews at 0.0001 mm, so Weld is for seams wider than that. The panel is `web/src/mesh/WeldTool.tsx`. Not built: a count of what would be welded before it runs, and sliver and loose-bit sizes in the same step (#865).

Smooth is the `smooth` finish step (`size` is the strength), a mesh step like Reduce and free to mix with it in any order. The arithmetic is `packages/kernel/src/mesh/smooth.ts`: Taubin's in-and-out pass, 1 to 10 times by strength, with corners on an open rim held; it comes with the mesh tools chunk. The panel is `web/src/mesh/SmoothTool.tsx`. Not built: a picked or painted area, a keep-volume switch (it always keeps it, within about 2%), keeping marked sharp edges, and showing the largest distance moved, which the kernel already works out (#890).

Separate is the `separate` feature (`part`, and `bodies`: the new bodies, biggest piece first). Each new body is the source with a `piece` op (`index`), and the source gets `piece` with `others`, so pieces not asked for stay with it; the kernel side is `pieceOf` in `occt/surfaces.ts`, which orders the skins by size and then by lowest corner so the order holds when earlier steps change. The panel is `web/src/mesh/SeparateTool.tsx`, and counts with the same check Check geometry runs. Not built: separating a picked area or a face group, dropping small bits in the same step, and a preview that colours each piece (#893).

Plane cut (#887) is Split body, not a tool of its own: a sewn mesh is a body of flat faces, so the kernel's boolean cuts it and caps it (about half a second for 5,000 triangles, less than sewing the import took). A mesh with gaps goes through `splitAlong`, as a surface does. Not built: a plane placed with a gizmo, the cut as a face group, and a cut on the triangles themselves for meshes too big to sew (#854).

## How it's built

- Combine on a mesh held as triangles (#892) is made on the triangles with Manifold (`packages/kernel/src/mesh/combine.ts`, Apache 2.0, loaded by the worker the first time a model combines such a mesh): the body it is combined with is meshed for the job, and the answer is a mesh too. The mesh must be the body kept (the first one picked). A cut with a fit gap, a mirrored or patterned combine, and a solid kept with a mesh as the tool still go through OpenCascade, so they are held to its 30,000 faces. Split body along a plane takes the same route for a mesh with no gaps (`half` on the combine: Manifold trims by the plane and caps the cut); one with gaps is still split open by OpenCascade. STL, 3MF, GLB and URDF export write a mesh's own triangles, and its weight comes from its volume and area when it is too big for a solid body.
- An imported STL or 3MF is held as its triangles (#854). `packages/kernel/src/mesh/skin.ts` works the body out from them with no OpenCascade: corners welded, flat and repeated triangles left out, faces turned the right way out, flat runs of triangles grouped into faces, and the volume, area and centre measured. That is what is drawn, measured and checked, so 250,000 triangles take about 2 seconds where sewing 100,000 took three minutes. The OpenCascade body is built only when a tool needs it (Fillet, Combine, Recognise features, Split), by `skinShape` in `occt/skinshape.ts`, one flat face per group with shared edges, so the faces, edges and corners keep the numbers they are drawn with. OpenCascade can't hold a mesh of more than about 30,000 faces (`SKIN_FACE_LIMIT`): such a mesh stays drawn, and the step that needed the body says to reduce it first. Imports made before this keep the sewn body (`skin` is not set on their import step), so the faces their later steps picked keep their numbers.
- A surface body is a part with `sheet` (`SheetSpec` in `packages/kernel/src/document.ts`): the body and faces it was taken from, by number and by name (#47), the offset, and where the source stood when it was made. The `surface` feature makes one; `thicken` is a body op like Shell.
- `packages/kernel/src/occt/surfaces.ts` holds the geometry: `sheetOf` (copy and offset), `thicken`, `patch`, `stitch`, `trim`, `untrim`, `mergeFaces`, `extend`, `ruledFrom`, `withoutFaces`, `isSurface` and `openEdges`.
- Patch and Unstitch are `surface` features with `how` set; Unstitch also puts an `unface` op on the body it opens. Stitch is a `combine` feature whose tools have `op: "stitch"`, so the joined surfaces are used up the way Combine uses its tools.
- Trim is a `combine` feature too, with `op: "trim"`: its tool always stays, and `drop` holds a point on each piece removed, in the surface's own coordinates, so the pieces are found again by where they are when earlier steps change. The surface is split with `BRepAlgoAPI_Splitter`; faces that share an edge the cut did not make stay in one piece.
- A sweep or a loft made as a surface is built without ends in the first place (`surface` on its spec: the pipe shell is not closed into a solid, the loft is made as a shell); an extrude or a revolve has its flat ends taken off.
- Untrim and Merge faces are finish steps too (`untrim` with an edge of each hole, `mergeFaces` with no picks). Untrim rebuilds the face on its own surface from its outer wire and the holes that stay; Merge faces is `ShapeUpgrade_UnifySameDomain`.
- A ruled surface is a `surface` feature with `how: "ruled"`, `rule` and `angle`; its strips are the ones Extend makes, leaning. A rim that closes on itself is ruled in two halves, because one closed strip can twist on the way round.
- Boundary fill is a `surface` feature with `how: "fill"`: `part` and `walls` are the bodies round the space, and `drop` holds a point in each space to leave empty. `BOPAlgo_MakerVolume` is not in the build, so a box round every wall is cut along all of them with `BRepAlgoAPI_Splitter`; the pieces that reach the box's own sides are the outside, and the rest are the cells.
- Split body along a surface is the `split` feature with `tool` (the body split along) and `extend`. The body is cut with `BRepAlgoAPI_Splitter` and each piece is kept or dropped by which side of the surface it is on, judged where the piece meets the surface: a solid's cut face looks back at it, a surface leaves its cut edge heading away. A surface split along a plane goes the same way, with a flat face as the tool. Extending a one-face surface is `BRepLib.ExtendFace`; one with more faces grows from its open edges as Extend does.
- Extend is a finish step like Fillet (`type: "extend"`, edges by number and name, `how`). A straight edge is swept along its one outward direction; a curved one gets a ruled strip (Tangent, Square) or a strip fitted through points walked along the surface itself past its edge (Natural).
- The built mesh of a surface carries `open: true`, which is how the view knows to draw both sides and how the app tells a surface from a solid.
- `web/src/surface/` is one chunk for all the tools, loaded the first time one is picked. The tab's name and each tool's icon and command are all that load with the app.

## What the engine can and can't do (#851)

The shipped OpenCascade build (replicad-opencascadejs 1.2.1) was tried for every tool in the epic.

- Works: sewing faces into a shell, filling a boundary (patch), ruled and lofted sheets, sweeps as shells, splitting faces with a tool, sections, offsetting a shell, thickening, and checking a shape's validity.
- Thicken needs two routes. OpenCascade's simple thick solid is right for one face or for faces that run smoothly into each other, and wrong on a creased shell (it leaves the corners unmitred or turns the solid inside out). Offsetting by intersection mitres a creased shell correctly, but can blow up on smooth runs. So smooth sheets take the simple route and creased ones are offset by intersection, walled with ruled faces round the open edges and sewn solid.
- Missing from the build: whole-shape healing (`ShapeFix_Shape`, `ShapeFix_Shell`, `ShapeFix_Wireframe`), free-boundary analysis (`ShapeAnalysis_FreeBounds`), defeaturing, self-intersection checks (`BOPAlgo_CheckerSI`, `BRepExtrema_SelfIntersection`), curvature at a point (`BRepLProp_SLProps`) and projection of curves onto faces. Open edges are found by counting how many faces share each edge instead. Check and repair (phase 2) needs either the trimmed custom build (#43) with these added, or its own TypeScript for the mesh side.

## Not built yet

The rest of epic #842, in the order chosen for it: open sketch curves as profiles; then check and repair, mesh editing, mesh to surfaces, analysis and file formats. Patch has no guide curves or curvature continuity yet, Stitch does not show which edges will join before OK, and Unstitch takes picked faces only, not a whole body at once. Open edges are not yet drawn in their own colour (#856), and the mock-up session with a person (#852) has not been run. Trim cuts with one body at a time, not yet with a plane or a sketch curve, lights the whole surface rather than each piece under the pointer, and has no way to click a removed piece back short of putting them all back. Extend leaves a notch where two extended edges meet at a corner, and has no arrow to drag. Untrim takes out holes inside a face only, not the outer trim, and Merge faces works on a whole body, not on picked faces. Boundary fill fills every space its walls close off: the model file can leave chosen spaces empty, but the tool has no list of cells with volumes to tick yet, makes a new body only (no join or cut), and its step cannot be reopened to change the walls. Delete face heals by growing the neighbouring faces on their own surfaces (`deleteFaces`: `BRepLib.ExtendFace`, the cells they close with the faces that stay, then Merge faces), since the engine we ship has no defeaturing; it gives up with a message when those faces cannot meet, as with a fillet between two other fillets, and it works on solids only when healing. Replace face is the same healing with the surface as one more wall (`replaceFaces`); it takes one surface body, works on solids only, and its step cannot be reopened to pick another surface. Split body takes a surface body to split along, not yet one face picked off a solid, and has no Split face (dividing faces without separating the body). A ruled surface has no direction type yet, does not take sketch curves, and leaves the corner open where two of its strips meet at an angle.
