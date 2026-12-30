# Fixtures

Real models that once broke BetterCad (#106), kept so the bug stays fixed. The nightly run opens every `.bcad` here,
rebuilds it at fine quality, and checks its bodies against the `.expected.json` beside it (volume, area and face count).
It also exports each one to STL and STEP and reads them back.

## Adding one with a bug fix

1. Ask the person who reported it whether you may keep the model. Then anonymise it: rename the model and its parts,
   and drop anything personal from feature names.
2. Put it in a folder named for the issue, such as `fixtures/123-fillet-on-seam/model.bcad`.
3. Write its expectations once the fix is in: `NIGHTLY=1 UPDATE_GOLDEN=1 npm run test:nightly`.
4. Check the new `.expected.json` by hand. Do the volume and face count make sense for the model?
5. Commit both files with the fix.

`format/schema1.bcad` is the first saved-file format's test model. It isn't a bug, but it keeps the old format opening.

## Drawings

`drawings/` holds models with a drawing in them (#570): a flange with a bolt circle on an ISO sheet, the phone stand
on an ASME sheet, and Too Tall Toby's 01-03 C Clamp Base (`docs/speed-modelling.md`) on an ISO sheet, whose published
drawing the sizes in its `.auto.txt` can be read against. `web/src/drawing/fixtures.test.ts` makes them, draws their views with the real kernel, and keeps a
golden list of what Auto dimension offers for each in `*.auto.txt`. `UPDATE_GOLDEN=1 npm run test:golden` writes them
again after a deliberate change.

## Electronics

`electronics/` holds saved electronics designs (#667): the Pico servo board sample, the manufacturing test board, a
design that turns everything every way, an Eagle project as it came in, and a board left unfinished on purpose. Each
`*.design.json` has a `*.golden.txt` beside it with its nets, what Push to PCB would change, and what the schematic
and board checks say. `packages/electronics/src/fixtures.test.ts` reads them in `npm run test:golden`; nightly it also
writes each board's order files for every board house and reads them back, and sends each design out to KiCad and
home again. `UPDATE_GOLDEN=1 npm run test:golden` writes them again after a deliberate change.

## Fusion files

`f3d/` holds Fusion `.f3d` files from cadmpeg's sample set (https://github.com/cadmpeg/cadmpeg, `corpus/f3d`),
all released under CC0 1.0: `1WireRGBWController.f3d` (Alastair D'Silva, a 59-step enclosure with 15 sketches and
206 parameters) and three small Fusion API saves by ZorbaTHut (`as_built_rigid_joint`, `extrude_sign_user_parameter`,
`sketch_origins`). `packages/f3d/src/f3d.test.ts` opens them with the real reader (#1051). Five more Fusion API saves
from the same CC0 set test rebuilding Fusion's steps (`packages/f3d/src/rebuild.test.ts`): `combine_cut_split`,
`combine_join_then_fillet`, `extrude_cut_taper_one_sided`, `fillet_three_edges_at_corner` and `region_D`; and three for patterns:
`sym_q3_both` (a 3 × 3 pattern run both ways), `circular_compute_optimized` (round an axis off the origin) and
`combine_pattern_copies` (a pattern of bodies, then combined); and two for components: `occurrence_creation_placements`
(four components, three of them moved) and `timeline_marker_after_occurrence` (a rolled-back timeline marker); and `thin_extrude_center`, a thin extrude centred on
its outline, `thin_extrude_open_arc_side1`, a thin wall on open lines and an arc (#1061), and `shell_two_faces`
and `shell_closed`, a box hollowed with its top and bottom open and one hollowed sealed, and `suppressed_grid_middle`
and `circular_suppressed`, patterns with copies left out (#1072), and `coil_newbody_plane` and `coil_face_cut`, a spring
on the XY plane and a coil cut into a block (#1073), and `suppressed_symmetric_both` and `circular_symmetric_optimized`,
patterns that run both ways (Fusion's Symmetric), one with copies left out, and `box_neg`,
`cylinder_primitive_prefixed_489` and `join_box`, Fusion's Box and Cylinder primitives, one joined to a body, and `reverse_normal_two_bodies`,
`open_profile_surface_revolve` and `symmetric_surface_revolve`, surfaces extruded and revolved from open lines and a
closed shape.
