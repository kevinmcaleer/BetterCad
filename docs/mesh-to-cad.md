# Turning a mesh into editable geometry

An STL or 3MF holds triangles, not faces: a hole is a ring of flat strips, so it can't be resized, and the body refuses
fillets and chamfers. Recognise features (epic #437) reads what the triangles were made from and builds an editable
copy. This first release makes holes editable.

## Using it

1. Import an STL or 3MF.
2. Right-click the body and choose **Recognise features…** (also in the command palette).
3. The panel lists the holes it found, grouped where they match ("4 × 3.4 mm holes, through, M3 clearance"), and
   draws their rims on the model. Untick any you want left alone. Click a rim in the view to tick or untick it.
4. **Convert** makes a new component, "name (editable)", with one Convert step and a Hole step for each group. The
   mesh stays in the model with its eye off.

The Hole steps are ordinary ones: change the size, add a counterbore, move a point, or delete the step and the hole
is gone. The editable body also takes fillets, chamfers and shells, which a mesh refuses.

If the mesh has been thinned out, repaired or scanned, set **Mesh** to Rough or Very rough to allow more slack.

## What it finds

| Shape | Found | Becomes |
| --- | --- | --- |
| Hole right through, or blind with a flat bottom | Yes | Hole step |
| Counterbore, countersink | Yes, on a clean mesh | Hole step with that head |
| Hole with a drill point | Yes | Hole step with a flat bottom |
| Hole starting on a curved or sloping face, or with more than one step | Listed with the reason | Left in the mesh |
| Six sides or fewer | No: that is a pocket, not a hole | Left in the mesh |
| Other round faces and round edges | Counted in the summary | Left as facets (chamfers and fillets come next, #444, #445) |

Recognition needs a mesh without gaps. One with gaps is refused with a message that points to Check geometry, whose
card offers Close holes and Remove loose bits (`docs/surfaces.md`). Once those have repaired the body, Recognise
features reads it as it stands: the triangles come from the repaired body, not the file, and the converted body
keeps the repair steps. Any other step on the body still turns it away. A mesh
that is mostly sculpted (under a third of its surface flat or round) gets a note, since there is little to find.

## Rebuild as a sketch and an extrude (#454)

Many printed parts are a flat outline pushed to a thickness: plates, brackets, mounts. When the mesh is one of those, the Recognise features panel says so ("This part is a flat outline, 5 mm thick: 4 lines and 1 circle") and offers **Rebuild as a sketch and extrude**. That makes two steps: a sketch on the part's base with the outline as lines, arcs and circles, and an Extrude to the measured thickness. The mesh stays in the model with its eye off, as Convert leaves it.

Use it when you want to change the outline itself: open the sketch and change a size. Use Convert when the shape is right and only the holes need to change.

How it decides (`web/src/recognise/rebuild.ts`, loaded when the panel opens): along each of the world's three axes the mesh is cut at a fifth, a half and four fifths of the way up. It is flat-sided along an axis when the three cuts have the same area and length round (within 0.5%) and that outline times the thickness is the mesh's own volume (within 2%, so small chamfers and fillets on the rims pass and are left off, and the message says by how much the rebuilt part differs). When more than one axis fits, the thinnest wins. The outline is fitted as Section does it (docs/surfaces.md). The sketch gets the constraints that plainly hold, then a diameter for each circle, a radius for each arc, one fixed corner, each hole's place across and up from that corner, and line lengths, each kept only where it takes away a degree of freedom. A square plate with a hole comes out fully constrained.

### Stepped parts

A part with more than one thickness, such as a base with a block on it, or a plate with a pocket or a blind hole, is rebuilt as a sketch and an extrude for each level. The panel says "This part is 2 flat outlines stacked, 13 mm tall" and the button reads **Rebuild as 2 sketches and extrudes**. The first extrude makes the body and each later one joins it, so the result is one body, and each level has its own sketch to change.

The levels are the part's flat faces square to the axis (those with at least a thousandth of all its level area, so a sliver does not count). Between each pair the three cuts must agree as above, and the layers' volumes must add up to the mesh's. Up to eight layers. When more than one axis fits, the one with the fewest layers wins, then the thinnest: an L-shaped bar is one outline pushed along its length, not two blocks stacked.

### Features on the sides

A hole drilled across the part, or an edge chamfered or rounded along its length, is no part of the outline seen from above. Each comes back as its own sketch, on the plane square to the way it runs, and an Extrude that cuts it from the body after the layers. The panel says "8 flat outlines stacked, 35 mm tall, with 2 cuts from the side".

How it reads them: faces that are neither level nor upright are side features. Each must run straight along one of the other two world axes, and the ones that touch are one feature. Its shadow on the plane square to that axis is its profile. A closed profile is a hole or pocket from the side. An open one must start and end on the part's bounding box: it is a corner cut away, and is closed round the outside of the box, a little past it so the cut clears the part. A cut that reaches the part's end carries on a little past it too.

The layers are then read from the mesh with those faces taken out, and each gap they leave joined straight across, so each layer is the part as it stood before the cuts.

The proof is by points, since the cuts' volumes are not simple to add up: up to 400 points scattered through the part's box must fall inside or outside the rebuilt shape just as they do the mesh, with no more than one in a hundred out. When more than one axis fits, the one with the fewest side cuts wins, then the fewest layers, then the thinnest. Up to 12 side cuts.

### Sizes that hold the sketch

Each sketch is held all the way: diameters and radii first, then where each hole is from the lowest, leftmost corner, then lengths. What those leave loose (a pocket that touches nothing else, the ends of an arc or a sloping line) is placed across and up from the same corner. A busy outline takes a few seconds to hold, so the sketches are drawn one at a time and the panel says "Drawing sketch 3 of 10".

Tried on real files: a machined block with 8 levels, a cross hole and a chamfer (10 sketches, about 10 seconds), a 356 mm tray with 22 holes, and a stepped cube all come back with the mesh's volume. Parts with cones, countersinks or blended fillet corners are turned away.

### Round holes

A round hole that runs down (or up) through the layers is taken out of their sketches and added as a Hole step on the face it starts from, so you change its size in one place and can give it a screw size. Holes of the same size and depth from one face are one step. A hole that is wider at its mouth comes back as a counterbore, and one that stops inside the part as a blind hole. What no drill makes stays a circle in the sketch: a round pocket closed at both ends, a hole wider inside than at its mouth, a round island, and the outside of a tube. Holes drilled from the side are still cuts from a sketch.

Tried on real files: the machined block's 8 counterbored holes are one Hole step, the tray's 22 holes are 6 steps by size, and a tube keeps its outside in the sketch with its bore as a hole; each keeps the mesh's volume.

Not done yet: parts that lie at an angle to the world's axes, faces that lean two ways at once (a cone, a sloped pocket floor), a chamfer on a step that does not reach the part's bounding box, chamfered or filleted rims as Chamfer and Fillet steps, countersunk holes, and holes from the side as Hole steps.

## How it works

Recognition is plain TypeScript in `packages/kernel/src/recognise`, with no OCCT, and loads in the kernel worker the
first time the tool runs:

1. `mesh.ts` welds the loose triangles into one mesh with neighbours and gathers them into flat facets.
2. `holes.ts` finds round rims (a closed loop on a flat facet whose corners sit on a circle), then follows the wall
   from each rim: triangles whose corners lie on one straight line in height and radius about the rim's axis. A crease
   starts the next wall; a flat face square to the axis ends it as a shelf, an open end or a floor.
3. A chain of inward-facing walls from a rim is a hole. Its narrowest cylinder is the hole; a wider cylinder or a cone
   before it is the head.
4. `surfaces.ts` fits cylinders to what is left, for the summary.

The same triangles always give the same holes in the same order. Half a million triangles take about three seconds.

### Why "plug and re-cut"

The spike (#438) found that the OCCT build we ship (replicad-opencascadejs 1.2.1) has no defeaturing and no way to
swap a face's surface, so facets can't be replaced in place. Booleans are there, so Convert does this instead:

1. Sew the mesh into a solid, as import already does.
2. Fuse a cylinder into each chosen hole, 0.01 mm wider than the hole so it swallows the facets. On a test plate this
   took 187 faces down to 6.
3. The Hole steps then cut true cylinders, exactly as they do on any body.

The result is valid, its volume matches the part the mesh came from, and its faces get stable names, so later steps
can pick them. The Convert step stores the plugs it found, so a rebuild never runs recognition again.

## Tests

- `recognise/recognise.test.ts` is the scoring harness (#439): parts built in the kernel with known holes, meshed at
  three qualities, turned and shaken, scored for holes found, missed and false.
- `recognise/convert.test.ts` covers the Convert step and its Hole steps through the model builder.
- The `convert-mesh-hole` golden pins the plug and re-cut geometry.
- `web/e2e/recognise.spec.ts` imports a plate and converts it in the browser.
