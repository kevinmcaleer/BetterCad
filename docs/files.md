# Files

## .bcad

A BetterCad model is a `.bcad` file: pretty-printed JSON (MIME type `application/vnd.bettercad+json`) that holds
the timeline, sketches, parameters, named views, body names and looks, and a 320 × 200 PNG thumbnail. It never
holds geometry or meshes; opening a file rebuilds the model from its steps.

```json
{
  "schema": 1,
  "app": "bettercad",
  "version": "0.1.0",
  "id": "m…",
  "created": "2026-11-07T10:00:00.000Z",
  "modified": "2026-11-07T10:05:00.000Z",
  "name": "Bracket",
  "document": { "format": "bettercad", "version": 2, "name": "Bracket", "features": [], "looks": {} },
  "thumbnail": "data:image/png;base64,…"
}
```

- The schema is [`packages/kernel/src/bcad.schema.json`](../packages/kernel/src/bcad.schema.json); files are checked
  against it when they load.
- Document keys are written in sorted order with 2-space indents, so the same model always writes the same bytes and
  a diff shows only what changed.
- Older files are migrated forward one schema at a time (`packages/kernel/src/migrations/`). Schema 0 is the bare
  document the editor downloaded before `.bcad` (`*.bettercad.json`); those still open.
- A file from a newer BetterCad opens with a warning. Steps this version doesn't know are kept and saved back
  unchanged; they show as problems on the timeline.

## Drawings

A model's drawings (#555) are saved in it, under `document.drawings`: each drawing's sheets, with the page size,
standard and title block, where each view sits and what it shows, and the marks and dimensions with the names of the
edges and faces they are fixed to. A view's lines are not saved; they are worked out from the model when the drawing
opens. The types are in `packages/kernel/src/drawing.ts`.

The schema number did not change for drawings: a file without any is exactly as it was, and a BetterCad from before
drawings keeps the `drawings` list as it found it and saves it back, as it does any field it doesn't know.

The electronics design (#606) is saved the same way, under `document.electronics`: the components used, the schematic
sheets and the board. See `docs/electronics.md`; the types are in `packages/electronics/src/model.ts`. The schema number
did not change for it either.

## Saving

In Chrome and Edge, Save writes back to the file you opened or last saved, without a dialog, and the file joins
Recent files in the File menu. Save as picks a new file, and the model takes the file's name. In Safari and Firefox,
Save downloads a `.bcad`.

| Command     | Keys            |
| ----------- | --------------- |
| New model   | Ctrl+N          |
| Open…       | Ctrl+O          |
| Save        | Ctrl+S          |
| Save as…    | Ctrl+Shift+S    |

## Autosave

Every change is written to this browser's storage (IndexedDB) 3 seconds after you stop, and at once when the tab is
hidden or closed. If a model has changes that never reached a file, the next visit offers to recover it. Discard
keeps the copy for a day before it is gone. The last 20 models are kept.

## Export

Export (Ctrl+E, or Export… in the File menu) writes files for printing and for other CAD tools. Every export comes from
the exact solids in the geometry engine, never from what the view draws.

| Format | For                                     | What's in it                                                               |
| ------ | --------------------------------------- | -------------------------------------------------------------------------- |
| STL    | Any slicer                              | Binary triangles, "BetterCad name" in the header                           |
| 3MF    | Modern slicers (Prusa, Bambu, Cura)     | Millimetres, the model's title, one named object per body                  |
| STEP   | Fusion, FreeCAD, Onshape, CNC           | AP214 exact solids in millimetres, each body named                         |

- Resolution sets how far the triangles may stray from the true surface: Draft 0.1 mm, Normal 0.02 mm, Fine
  0.005 mm, or a custom value. It's an absolute distance, so small and large parts get the same accuracy. STEP is
  exact and has no resolution.
- The dialog estimates the triangle count and file size before you export; the export reuses those triangles.
- Place on the bed moves everything so the lowest point is at Z = 0. Turn it off to keep the model's coordinates.
- All bodies go in one file, or pick Selected, or Each on its own for one file per body (in Chrome and Edge you pick a
  folder; elsewhere each file downloads).
- Hole shapes that haven't been grouped with a solid are left out, with a warning and a Group them now button.

## Import

Open (Ctrl+O) also takes STL, STEP (.step, .stp), 3MF and Fusion (.f3d, .f3z) files, and so does dropping them on the view or pasting them.
They're added to the open model as an Import step on the timeline; a dropped file stands where you drop it on the grid.

- STEP files come in as exact solids, one body per solid. They work with every tool, fillets included.
- STL and 3MF files come in as mesh bodies: their triangles are sewn into a solid, and flat runs of triangles merge
  into single faces. You can move, turn, measure and combine them, but not fillet, chamfer, shell or push/pull them.
  Use a STEP file for that.
- A mesh with gaps stays open and can't be combined; BetterCad says so when you import it.
- A robot's .zip (a URDF and its STL meshes, from Snakie or BetterCad's URDF export) opens as a new model with a
  component per link (docs/robotics.md, Opening a robot).
- Fusion files (.f3d) bring their bodies, sketches and user parameters (#1051). The bodies are exact solids where
  Fusion had them, turned so Z is up. Each sketch becomes a Sketch step with its constraints and sizes, named as in
  Fusion, and sizes driven by a parameter keep their expression. Opened into an empty model, Fusion's own steps come
  in as BetterCad steps too (Extrude, Fillet, Chamfer, Shell, Combine and Pattern, named as in Fusion), with their bodies in
  components named as Fusion's, so editing a sketch or a parameter changes the bodies; they are kept only when they
  make the same bodies Fusion did (same count, volumes within 0.2%, in the same places). A design with a step that has
  no match yet (a pattern that leaves copies out on both sides, Mirror, Revolve, a tapered coil, a surface, a component used more than once) comes in as the finished bodies, and the note says which step stopped it. Mesh bodies (an STL brought
  into Fusion) have no exact solid, so they come in as meshes, through a 3MF of their triangles. The first Fusion file you open
  downloads its reader, about 11 MB, once, with a progress card; the installed app downloads it with each update instead, so it is ready offline. A note says what didn't come across.
- The file's bytes are kept in the `.bcad` (by content hash, once per file), so the model rebuilds without the
  original.
- Drop a `.bcad` to open it; BetterCad asks first if you have unsaved changes.

For how the formats compare and which ones come next, see [cad-formats.md](cad-formats.md).
