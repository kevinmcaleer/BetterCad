# Learn BetterCad: course outline (draft)

> **Draft for Kev to agree (#110).** Seventeen lessons of 5 to 15 minutes each. Once the outline is agreed, the lessons
> are written in the kevsrobots course builder's format and added to `kevinmcaleer/kevsrobots.com` in a separate PR.
> Help → Learn BetterCad links to `https://www.kevsrobots.com/learn/bettercad/` (`web/src/help/about.ts`); change it
> there if the course lives somewhere else.

Lessons 2 to 4 quote the first-run tour (`web/src/tour/tour.ts`) word for word, so the tour and the course teach the
same thing. If the tour copy changes, change these lessons too.

Screenshots come from `npm run docs:shots`, which saves every sample in Light, Dark and Holoroom to `docs/images/`. Run
it again whenever the interface changes.

Each lesson ends with a short exercise and a `.bcad` file you can compare your model against.

| # | Lesson | Minutes | What you learn | Exercise and answer file |
| --- | --- | --- | --- | --- |
| 1 | Introduction | 5 | What BetterCad is for, how it runs in the browser and works offline, and a tour of the screen: the welcome card, the top bar or ribbon, the browser, the view cube and named views, the timeline and properties. | Open the bracket sample from the welcome card and find its parts. `bracket.bcad` |
| 2 | Look around and sketch | 6 | Tour steps 1 and 2: "Drag to look around. Right-drag or drag two fingers to pan, scroll or pinch to zoom." "Press Sketch (K) and click the ground. Draw a rectangle with R, then press Enter to finish the sketch." | Sketch a 40 × 20 mm rectangle. New: `lesson-02.bcad` |
| 3 | Extrude and fillet | 7 | Tour steps 3 and 4: "Press Extrude (E), click inside the rectangle, type 10 and press Enter." "Press Fillet (G), click the top edges, type a radius like 2 mm and press Enter." | Make a 10 mm block with 2 mm rounded top edges. New: `lesson-03.bcad` |
| 4 | Export your first print | 5 | Tour step 5: "Press Ctrl+E, or Export from the File menu, and save the STL." STL, 3MF and STEP, and when to use each. | Export the block as 3MF. Same file as lesson 3 |
| 5 | Sketching with constraints | 10 | Lines, arcs, circles and slots; horizontal, vertical, coincident, tangent and collinear constraints; AutoConstrain; Find open ends; reading a fully constrained sketch. | Constrain a slot shape fully. New: `lesson-05.bcad` |
| 6 | Dimensions | 8 | Dimensions placed by the pointer, named dimensions (d1, d2…), typing expressions like `20 / 2` or `d1 * 2`, and changing a dimension later to resize the part. | Make a plate whose holes stay centred when it is resized. New: `lesson-06.bcad` |
| 7 | Push, pull and shapes | 8 | Push and pull faces, the shapes library (box, cylinder, wedge…), and moving and rotating parts. | Build a simple enclosure from shapes. New: `lesson-07.bcad` |
| 8 | Combining parts and holes | 10 | Join, cut and intersect; the Hole tool, screw sizes and fits; the printer's hole offset and the calibration coupon. | Add M3 clearance holes to the enclosure. `hole-calibration.bcad` |
| 9 | Fillets, chamfers and shells | 8 | Rounding and bevelling edges, and hollowing a part with a wall thickness. | Shell the enclosure to 2 mm walls. `box-with-lid.bcad` |
| 10 | The timeline and parameters | 9 | Editing earlier steps, rolling back, dragging steps to reorder, naming parameters in the Parameters dialog and driving the model from them. | Make the enclosure's width a parameter. New: `lesson-10.bcad` |
| 11 | Saving, sharing and printing tips | 8 | The File menu, saving to your account and My models (folders, projects, model peek), share links and suggesting a model for the community, and the print checks: overhangs, thin walls, and orientation suggestions. | Find and fix an overhang in the bracket. `bracket.bcad` |
| 12 | Project: a phone stand | 10 | Building the phone stand sample from scratch using everything above. | Build the stand, then compare. `phone-stand.bcad` |
| 13 | Your first board | 15 | The electronics workspace: the schematic, Push to PCB, routing a track, the checks and the order files. Written out in [lessons/your-first-board.md](lessons/your-first-board.md). | Change the sample board and save its order files. `pico-servo-board.bcad` |
| 14 | Build a robot board from blocks | 15 | Circuit blocks: placing them, Connect to… and Join I2C, the block checks, folding, and blocks on the board. Written out in [lessons/robot-board-from-blocks.md](lessons/robot-board-from-blocks.md). | Build the power and motor circuit for a robot. `robot-blocks.bcad` |
| 15 | Make a drawing | 10 | A drawing of the bracket: base and projected views, Auto dimension, Arrange dimensions, centre marks, the title block, following the model and PDF export. Written out in [lessons/make-a-drawing.md](lessons/make-a-drawing.md). | Draw the bracket and export a PDF. `bracket.bcad` |
| 16 | Render your model | 10 | The Render view: lighting, backgrounds, depth of field, Paper, Save image, the film strip, Draw on and camera moves. Written out in [lessons/render-your-model.md](lessons/render-your-model.md). | Save a picture and a Draw on video of the phone stand. `phone-stand.bcad` |
| 17 | Build with Ask AI | 10 | Setting up your own AI key, describing a part, reading the plan, changing it by asking, Undo this answer, and finishing it by hand. Written out in [lessons/build-with-ask-ai.md](lessons/build-with-ask-ai.md). | Build a motor mount plate, then fillet its corners. No answer file: every AI builds it a little differently. |
| 18 | Make a motor shield for an Uno | 15 | A board built to a standard: Start a shield or HAT, the locked outline and headers, Join it for me on the Uno's pins, Lay it out, the Uno under the board in 3D and the PCBWay files. Written out in [lessons/make-a-motor-shield.md](lessons/make-a-motor-shield.md). | Build the shield, then compare. `motor-shield.bcad` |
| 19 | Build a two-wheel robot board from pieces | 10 | The Pieces stage, in Jigsaw or with 0 in Electronics: a Pico, motors, a distance sensor and USB-C power as pieces, Left to do, Power and Pins, the schematic drawn underneath, Make the board, Lay it out, and the pins file and starter program. Written out in [lessons/two-wheel-robot-from-pieces.md](lessons/two-wheel-robot-from-pieces.md). | Build the board, then save the two files. |

## Questions for Kev

- Is eighteen lessons the right length, or should lessons 5 and 6 merge into one?
- Should the course embed the launch video (#111) in lesson 1 once the video exists?
- The new `lesson-NN.bcad` answer files go in `web/public/samples/`. Should they also appear on the welcome card's starting points?
