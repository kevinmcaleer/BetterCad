# Electronics: the guide

BetterCad has an electronics workspace: draw a schematic, lay out a 2-layer board, see it in 3D beside the parts you
print, and save the files a board house needs. This is the guide for people using it. How it is built is in
[electronics.md](electronics.md); the parts library is in [electronics-library.md](electronics-library.md).

Open it from the Electronics tab on the top bar: it opens the view you used last in this model, or the schematic. Three views share one design, and a switcher at the top of the view
moves between them: Schematic (1), PCB (2) and 3D (3). A part you pick in one view stays picked in the others.

Want to see a finished one first? On an empty schematic, choose Open the sample board. It is a carrier for a
Raspberry Pi Pico with two servo headers, routed and ready to order. The lesson
[Your first board](lessons/your-first-board.md) walks through it.

![The schematic of the sample board](images/electronics-schematic.png)

## Build a board step by step

If you are new to this, start here. **Build a board** asks a few questions and takes you through six steps, from an
empty schematic to files you can order. Start it from the welcome card ("Build a circuit board"), from the card on an
empty schematic, or with **Build a board** on the Electronics toolbar.

1. **What you are making.** Pick the brain (a Pico, Pico W, Pico 2 or Pico 2 W), the power (USB only, a LiPo
   battery charged over USB, or three AA batteries), then list what the board drives and reads. **Add** puts a part
   on the list (DC motors, servos, distance sensors, line sensors, a Qwiic sensor port, buttons with a light, a
   buzzer), each row says how many, and the bin takes a row off. **Two-wheel robot**, **Line follower** and
   **Robot arm** fill the list in with one tap. The card counts the pins the list takes, and says so when the brain
   has none left. Motors and line sensors come in twos and servos in fours, so three motors get room for four.
2. **Your circuit.** The circuits for your answers are placed and joined for you: power, ground, and each signal on a
   pin that can do the job. The rules check has already run. Change my answers builds it again.
3. **Board shape.** The board is sized to fit your parts, with a hole for an M3 screw near each corner. Pick a credit
   card (86 × 54 mm) where the parts fit, or drag an edge to any size.
4. **Lay it out.** Press Lay it out: ground is poured, every track is routed and the pours are joined.
5. **Check.** The board check lists what is left, most lines with a button that fixes it.
6. **Order.** Save the files and upload them on PCBWay's order page.

While the path runs, the toolbar shows only the few tools a step needs. **Show all tools** brings the rest back, and
**Leave** ends the path with your board as it is. Start it again at any time and it picks up where the design has got
to. On a schematic of your own it carries on from your parts and never rebuilds them.

A battery board with four servos gets a true warning: the 5 V boost gives about 1 A, and four servos can ask for more.
Three AA batteries give about 4.5 V, which suits a Pico and small motors; servos and the distance sensor want 5 V, so
the card points you to the LiPo battery for those.

## Build from pieces

Jigsaw is the short way in: add `#/jigsaw` to BetterCad's address and it opens here, on the Pieces stage, with only the board tools on the top bar. **Open in BetterCad** brings every workspace back with the same model. The first time Ask AI in Jigsaw finds an AI key you saved for BetterCad, it asks before it uses it.

Press **0**, or choose **Pieces** on the switcher, to see your circuit as pieces that give and get. It is the quickest way to start a robot's board, and the schematic is drawn underneath as you go.

1. Choose **Add a Raspberry Pi Pico 2**. The microcontroller is the brain: it shares out its pins. For wifi, pick a
   Pico W, the **ESP32-C3-DevKitM-1** or the **Arduino Nano ESP32** from the Control shelf instead. The ESP32-C3
   board has eight free pins, so it suits a small robot. The Nano ESP32 has 22, and takes 6 to 21 V on its VIN pin.
   The **Arduino Nano Every** is a 5 V board with 22 pins that takes 4.5 to 21 V, so a 3.3 V I2C piece needs the level
   shifter piece. The **Arduino Nano RP2040 Connect** has 20 and takes 4 to 20 V; its 5 V pin is off until you solder the pads under
   the board, so feed 5 V pieces from a supply piece.
2. Under **Add a piece**, pick what your robot needs, such as **Two DC motors (DRV8833)**. Each piece joins to free pins by itself.
3. Read the piece's card. **Gets** is what it needs from the board, such as "VM 2.7 to 10.8 V, 2.4 A". **Gives** is what it offers, such as a 5 V supply or a motor output.
4. Look at **Left to do**. Each line names what a piece still needs and has a button to fix it: **Join it for me**, **Join to** a supply already on the board, or **Add** a piece that gives enough.
5. **Power** adds up what each supply is asked for against what it gives. **Pins** lists which microcontroller pin went to which piece. Under it, **Save pins.py** saves those pins by name for your program, and **Save a starter program** saves a short MicroPython program that tries each piece once: it drives the motors, reads the distance sensor and so on.
6. When nothing is left, choose **Make the board**.

While the stage is empty, **Open a robot made from pieces** opens a finished board to look round. The lesson [Build a two-wheel robot board from pieces](lessons/two-wheel-robot-from-pieces.md) walks through it.

Press **1** at any time to see the real schematic of the same circuit. Parts you draw there by hand stay in the design; Pieces tells you how many are not in a piece.

### Buses

A piece gives and gets power and single pins. A bus it **speaks**: the card lists those lines under Speaks I2C, Speaks serial or Speaks SPI. Join it for me knows each one. Serial crosses, so a piece's sending line goes to the microcontroller's RX. SPI pieces share one clock and two data lines, and each gets a chip select pin of its own. A voltage to measure goes to an analogue pin, and a speed or brightness line to a pin that can make PWM.

### Describe your robot

At the top of the shelf, type what your robot needs, for example "two 6 V DC motors, a LiPo battery and an ultrasonic range finder", and press **Build it with AI**. Ask AI opens with your words in its box. Send them and it tells you its plan first; when you agree it places the pieces, joins them, lays out the board, checks it against the [list of common mistakes](electronics-mistakes.md) and shows it in 3D. It needs an AI key of your own (see the Ask AI guide). While Ask AI is open the stage makes room for it, so the chat sits beside the pieces and you see each one arrive.

## Draw the schematic

1. **Place parts.** Press P for Components. Type what you want ("10k", "header 3", "pico"), pick a part and a
   package, and choose Place. Click to set it down; R turns it, X flips it left to right and Y flips it top to bottom while it is on the pointer. Esc lets
   go of it.
2. **Wire the pins.** Press W and click a pin, then click where the wire should bend, then the pin it goes to. A wire
   that ends on another wire joins it. Wires that only cross do not join; press J and click the crossing to join them
   with a dot.
3. **Name nets.** Press L, type a name and click a wire. Wires with the same name are joined, on one sheet or across
   sheets, so you can keep the drawing tidy without long wires. Power symbols (5V, GND) are in Components and join
   by name the same way. Point at a label to see a dashed line to the others with its name. Right-click a label to
   give it an arrow for which way the signal goes (Comes in, Goes out, Both ways), or to show its other ends.
   For a set of nets that run together, such as a data bus, press U and draw a bus, then name it D[0..7]. Click
   the bus to take a wire off it; each wire gets a label for one of its nets.
   **Right-click** the schematic for the things you can do there. Pick several parts (drag a box round them, or
   Shift-click) and right-click one to group them; on an empty place it starts a wire, a label or a bus there.
   A bigger design goes on more than one sheet: the plus beside the sheet tabs adds one, and right-click on a tab
   renames, moves, deletes or duplicates it. Duplicate copies a sheet as a block to use again, with its own part
   references. A label that carries on to another sheet says which; pick it to go there.
   To use a sheet as a block, pick the labels where it joins the rest and choose Sheet pin, then right-click its tab
   and choose Place on this sheet as a box. The box has a pin for each sheet pin; wire them up like a part's.
   Place it again for a second use: each use has its own parts, references and nets, but the drawing is one, so a
   change to the first sheet shows on every copy. Double-click a box to open its sheet. On the PCB, Repeat its board
   layout on the copies (on the same tab menu) lays the copies out as you laid out the first. Boxes go to KiCad as
   hierarchical sheets, one file for the block, and come back the same.
4. **Tidy it up.** Tidy up, in the Edit group or on the right-click menu of an empty spot, lays the sheet out the
   way people draw schematics: supplies in a row along the top in the order the power flows, the microcontroller in
   the middle, what it reads (buttons, sensors) on its left and what it drives (motor drivers, servos, lights) on its
   right. A bus runs round the microcontroller to both columns, with a labelled entry for each signal, and supplies
   join by name (5V, 3V3). Every pin stays on the same net; Undo puts the old layout back. Ask AI tidies the sheet
   this way when it checks a circuit it built.
5. **Write on the sheet.** The Draw group has Text, Line, Box and Circle, for titles, notes and boxes round a
   group of parts. Double-click a text note to change its words. Notes don't join anything.
6. **Mark pins you leave open.** Press Q and click the pin, so the rules check knows it is on purpose.
7. **Check it.** Press E for the rules check. It lists pins left unconnected, outputs wired together, nets with one
   pin and more, each with a way to fix it. Click a line to go to the spot. Choose the rules shows a table of which
   pin types may meet; click a cell to make that pair fine, a warning or an error.
   Each cause is one line: ten open pins are "10 pins are not connected", and the line opens to show each one.
   Some lines have a button that fixes them, such as Mark not connected for pins you are leaving open, or Add
   pull-ups for an I2C bus with none: it puts a 4.7 kΩ resistor from each line to 3.3 V. If a result is fine as
   it is, choose More, then Waive it, with a note.

![The rules check, open over the schematic](images/electronics-check.png)

The parts table (T) shows every part in one table. Change values, packages and part numbers there, several rows at a
time. Export saves the schematic as a PDF or an SVG, a netlist, or the whole design as a KiCad project. To make more than one build of a board, such as
one without the charger, choose New variant in the parts table: Values and Fitted then change that build only, and
Order the board asks which build to make the parts list and pick and place for.

On a phone or tablet the tools sit along the bottom, and you tap where you would click.

## Build from blocks

Not sure how a motor driver or a battery charger is wired? Use a block. A block is a small circuit that is already
drawn and checked: the parts, how they join, and the points you join to the rest of your design. There are 19 on the
Blocks shelf: power (USB-C, LiPo charger and protection, 5 V boost, 3.3 V regulators), motor drivers, servo headers,
level shifters, Qwiic and other connectors. More about each is in [electronics-blocks.md](electronics-blocks.md).

Or describe it: open Ask AI on the Electronics tab and type what you want, such as "a two-motor robot with a Pico
and a LiPo battery". It places the blocks, joins them and runs the rules check, as one step you can undo. See
[ask-ai.md](ask-ai.md).

1. **Place one.** Press P for Components and choose Blocks. Pick a block to read what it does and what it needs,
   then choose Place and click the sheet. It lands in an outline with its name on top, and its points on the edge.
2. **Join it up.** Pick the block. The card lists its points: Joined, Open or Needed, with the voltage each one
   takes. Connect to… beside a point offers the pins and points it can safely join; Join I2C joins SDA and SCL to a
   free I2C pair on your microcontroller in one go. Ground joins by itself.
   **Join it for me** does all the points that have one clear place to go: I2C to a bus, a 3.3 V or 5 V supply
   to the same voltage, and each signal the block needs to a free microcontroller pin that can do the job (any
   pin for PWM, GP26 to GP28 for analogue, the serial pins for TX and RX). It shows the list first, and says why it
   left the rest: a motor supply that takes a range of voltages, a motor's own connector, or a 5 V output that a
   3.3 V pin must not see.
   It knows the pins of the Pico family, the Arduino Nano, the Arduino Nano Every, the Arduino Nano ESP32, the Arduino Nano RP2040 Connect and
   the ESP32-C3-DevKitM-1. On a
   Nano ESP32, I2C goes to A4 and A5, SPI to the pins printed for it (D11 COPI, D12 CIPO, D13 SCK), and the boot pins
   B0 and B1 are left alone; the pins file gives each pin its GPIO number (D2 is GPIO5). On a Nano RP2040 Connect,
   A4 and A5 are for I2C alone and A6 and A7 are left alone, because they are inputs on its radio module. On the ESP32-C3 board it
   uses IO0, IO1, IO3 to IO7 and IO10, and leaves the boot pins (IO2, IO8, IO9), the USB pins and TX and RX alone.
   On a Nano, I2C goes to A4 and A5, analogue to A0 to
   A7 and PWM to D3, D5, D6, D9, D10 and D11; D0 and D1 are left for uploading, and a 3.3 V block's I2C is left
   for a level shifter, because the Nano's pins work at 5 V.
3. **Check it.** The rules check (E) says when a Needed point is open, when two outputs drive one net, when a 5 V
   output feeds a 3.3 V input, and when an I2C bus has no pull-ups or too many.
4. **Tidy up.** Drag the outline to move the whole block. Fold to a box hides its inside and leaves its points;
   double-click it to open it again. Double-click inside an open block to pick one part.

You can group your own parts too: pick them and press Ctrl+G (Cmd+G on a Mac) for Group. The outline moves as one
and keeps its name; Shift+Ctrl+G takes it apart. Save as block on a group's card keeps it in Your library to use
again, or Export saves it as a file to share.

Your design keeps its own copy of each block, so it never changes under you. When a block on the shelf moves on, the
copy shows an Update tag; the card says what changed, and Update swaps it for the new one with its points still
joined.

A block you save after laying it out keeps more: where its parts sit on the board and the tracks that run only
between them. Add it to another design and Push to PCB sets it down whole, already routed inside, so only the
joins to the rest of the board are left to route. The board check still checks those tracks against the new
board's rules. On the board, parts you move take the tracks between them along, so a routed block moves as one.

On the PCB a block's parts arrive together, laid out the way the block suggests, inside an outline with its name.
Pick the group from a part's card to move or turn them as one.

To see a whole board made this way, choose Open a board made from blocks on an empty schematic. The lesson
[Build a robot board from blocks](lessons/robot-board-from-blocks.md) makes it step by step.

## Make a shield or a HAT

A board that plugs into another board has to match it to a fraction of a millimetre. On an empty schematic choose
Start a shield or HAT, or open Board setup (B) on the PCB and pick under What it plugs into:

- **An Arduino Uno (a shield):** 68.58 × 53.34 mm with the Uno's outline, both header rows and four 3.2 mm holes.
- **A Raspberry Pi (a HAT):** 65 × 56 mm with 3 mm corners, the 40-pin socket and four 2.75 mm holes. Tick Slots for
  the camera and display cables if you need them.

The outline, the connector and the holes are locked, so a slip of the mouse cannot move them. Unlock the standard
lets you change them on purpose, and Put it back to the standard undoes that.

- The connector on the schematic stands in for the microcontroller. Join it for me wires each block to a pin that
  can do the job: PWM, analogue in, I2C or serial. It leaves an Uno's D0 and D1 for USB, keeps a Pi's two ID pins
  for the HAT ID memory, and will not wire a 3.3 V I2C part straight to an Uno's 5 V pins.
- A HAT needs the HAT ID memory block, from the Blocks shelf. If your HAT powers the Pi, put the HAT power
  protection block between your 5 V supply and the Pi's 5 V pins.
- Push to PCB keeps parts off the Uno's USB socket and power jack.
- The board check has a line for anything that no longer fits: a moved connector (with Put it back), a signal on a
  pin that cannot do it (Move to a pin that can), a 3.3 V block on a 5 V Uno's I2C pins (Add a level shifter), a
  supply joined straight to the Pi's 5 V pins (Add the protection), 5 V on a Pi signal pin, more current than a
  supply pin gives, a HAT with no ID memory (Add the ID memory).
- Export to KiCad keeps the connector and the holes locked, and they are still locked when the project is opened
  again. KiCad has no word for the standard itself, so pick it again in Board setup after opening a KiCad project.
- In 3D the Uno or Pi sits under your board, 11 mm down, so you can model a case round both. Hide it with its eye
  in the browser.

Two finished boards show the whole path: on an empty schematic choose Start a shield or HAT, then Open a motor shield
for an Uno or Open a robot HAT for a Pi. The lesson [Make a motor shield for an Uno](lessons/make-a-motor-shield.md)
builds the first one step by step.

Where the numbers come from is in `packages/electronics/src/standards`: each standard names its sources and the day
they were read.

## Find and make parts

Components opens with a starter library of a couple of hundred parts: resistors, capacitors, LEDs, headers, common
chips, modules such as the Raspberry Pi Pico, and connectors. Each shows its symbol, its packages and where it came
from. Star the ones you use.

![Components, with a part picked](images/electronics-components.png)

- **New part** makes your own: paste a pin list for the symbol, pick a package family and type its sizes, and save it
  to your parts.
- **Import parts** brings in KiCad files (.kicad_sym with the .kicad_mod footprints they use) or Eagle libraries
  (.lbr). Say where they are from and their licence; both are kept on every part.
- Your parts are kept in this browser, and with your account when you are signed in. Export saves them as one file
  you can share, and Open library adds a file somebody shared with you.

## Lay out the board

Choose Push to PCB in the schematic. It lists what it will do (make the board, add each part) before you say yes.
The parts land on the board, each block's parts together and blocks that join each other side by side, and a new
board grows to hold them. Sockets a cable plugs into (USB, battery, screw terminals) go to the outside, at the
board's edge. A socket a cable enters from the side is turned so its opening faces that edge and moved out to it,
where the way is clear. On a board you have already worked on, new parts take the first clear space; only what
has no room is set down beside the board. When the board is first made the Autoroute card opens. For a simple
board, press **Lay it out**: it pours
ground on both sides, routes every connection and joins the two pours with vias, as one step you can undo.
After that, the PCB tab shows how many changes the board is behind whenever the schematic has moved on; Update from
schematic brings it up to date and lists the changes first.

You can add a part from the PCB too: Shift+P opens Components there. Click where it goes on the board; R turns it, X
puts it on the other side. Its symbol goes on the schematic as well, beside the other parts, so the two stay one
design. Wire it on the schematic to give its pads nets.

![The sample board in the PCB view](images/electronics-pcb.png)

1. **Set up the board.** Press B for Board setup: width, height, corner radius and thickness, or take the outline
   from a sketch in your model so the board fits the case you are printing. You can also right-click a body, a flat
   face or a sketch and choose **Use as PCB profile**: a body gives its biggest flat face, and holes through it become
   cut-outs. The board follows its source, so when you change the model the board's shape changes with it, and one
   undo takes back both. If the face or sketch goes away, the board keeps its last shape and you are told.
   Pick a board house's rules here too, and whether vias are covered by the mask or left open. A via's own card can
   say otherwise for that one. Custom rules, at the bottom, give more room between two net classes (mains and
   logic), or a clearance and track width of their own inside an area, such as under a fine-pitch chip.
   Most boards need two copper layers. Layers gives you four or six: the inner ones show in the Layers card, L steps
   through them while you route, and a pour over the whole board on an inner layer makes it a ground or power plane.
   A plain rectangular board also resizes by hand: with the Select tool, drag any edge or corner of the board. The
   size shows as you drag, parts stay where they are, and a pour over the whole board follows. A board that follows
   a sketch or a face keeps the model's shape, so change it in the model.
2. **Place the parts.** Drag them into place. R turns a part, X flips it to the other side of the board, K locks it.
   Thin lines show which pads still need joining. Pick a track or a via and its net's section can give the net a
   colour for its lines, or hide them, handy for ground before the pour is drawn. Hidden lines still count as left
   to route.
3. **Route.** Press W and click a pad. Each click lays a piece of track with a 45° bend; click the pad it goes to and
   the track ends. Press V to drop a via and carry on on the other side. With Keep clear on, a track stops before it
   comes too close to anything else and says what is in the way. Or choose Autoroute. Lay it out does the whole
   board: ground poured on both sides, every connection routed, the pours joined. Route only lays tracks for the
   connections still to make, on both sides or one. Both leave your own tracks where they are. Stop keeps what it
   has done, and one undo takes its tracks out. It suits simple boards and finishing off; it lists any connection
   it finds no way for.
   Turn on Push and a track you lay moves other tracks aside to make room, keeping every gap. Pair routes two nets
   such as D+ and D- side by side: start on one pad, click the line between them, and both tracks follow at the
   same gap. The bar shows how long the net is as you go; type a Target length to see it against that. To make a
   net longer, pick one of its tracks and type the length you want: it gets wiggles to make it up.
4. **Pour copper.** Press P and draw round an area, usually the whole board for ground. The pour keeps clear of
   other nets and joins its own pads with spokes. Pour both sides, then pick a pour and press **Add stitching vias** to join them with vias every few millimetres.
5. **Add holes and text.** H adds a mounting hole for a screw. T writes on the silkscreen. If a board house will
   put the parts on, add three **Fiducials** near the corners, not in a line, so its camera can line the board up.
   A **Test point** clicked onto a track gives your meter's probe somewhere to land.
   To repeat a routed channel, pick its parts, press Ctrl+C, pick the matching parts of the next channel and press
   Ctrl+V. They are laid out and routed the same way, on their own nets.
7. **Check it.** Press E for the board check. It finds shorts, gaps that are too small, connections left to route,
   copper too close to the edge, holes too small or too close together and text too small to print, against the
   rules you picked. One line for each cause, worst first: a board that is not routed is one line with Route it
   for me, parts off the board have Move onto the board, and tracks that are too narrow have Widen them. Copper
   too close to the edge has Grow the board, which makes a plain rectangular board just big enough to clear it
   and moves nothing; a board shaped by the model keeps its shape, and the card says so.
   It also looks for what a robot board gets wrong. A track thinner than the current its block states, such as a
   motor driver's 1.2 A a motor, is listed with the width it needs, and Widen them widens each one where there is
   room. Lay it out routes those nets wide from the start, in a net class called Power. A decoupling capacitor more
   than 15 mm from the chip pin it steadies, a cable socket more than 15 mm from every edge, and a board with motor
   or servo blocks, 30 mm or more each way, with no mounting holes are warnings: the board can be made, it may just
   not work or fit well.
   The status strip says where the whole design stands: how many things there are to fix before you order, or
   Ready to order. Click it to go to the check with the first thing to fix. The order card leads with the same line.

Layers, bottom right, shows and hides each layer and sets the grid. Pours are drawn light so tracks over them stand
out, and the side you are not working on is dimmed; turn on Pours as outlines to see only their edges. Text on the
board is drawn in the same stroke font the Gerber files use, so what you see is what is printed.

Calculators, on the ribbon in both views, works out the width a track needs for a current, the current a via
carries, the resistor for an LED and a resistor's colour bands. A track width can be made a net class's width.

Press M to measure: click two points to read the distance between them, and its dx and dy. Pad, via and hole
centres, track ends and the board's edge snap. Press Ctrl+F in either view to find a part by its reference, value or
part number, or a net by its name: choosing a result goes to it, on whichever sheet it is, and picks it.

### Label the board

In the PCB view, choose **Silkscreen** on the toolbar. It writes the printed words a robot board wants:

- **Label the pins** prints what is on each pin beside every header, socket and terminal: "5V", "GND", "S1".
- **Name the pieces** prints each piece's name by its parts.
- **Add the name** prints the board's name and version in a corner.
- **Lettering** sets how the board's name is written: plain, bold, or in a box. The box is fitted again when you
  press Tidy or update the name. Any text can be bold: select it and tick **Bold**.
- **Add a QR code** prints a code for the link you type, such as your project's page, so a phone can open it from
  the board. It goes in a clear place on top, or underneath when the top is full. Keep the link short: a longer link
  makes a bigger code.
- **Tidy** moves any text that sits on a pad, a hole, the edge or other text to the nearest clear place.

Each is one step to undo, and making labels again replaces the last ones. **Take them off** removes what was written
here and leaves the text you wrote yourself.

**Colours** sets the board's colour and the ink's, with a sample of the two together. It warns when the ink would not
show, such as white ink on a white board. Press 3 to see the whole board in those colours.

**Will it print** checks every silkscreen text against what the two board houses print. PCBWay prints capitals from
0.8 mm tall and JLCPCB's standard silkscreen from 1 mm, both with lines from 0.15 mm (read from their own pages on
31 December 2026). A text's capitals are about three quarters of its size, so a size of 1.4 mm prints at both. The
labels written here are that size.

## Simulate it

Choose Simulate, in the schematic's tools, to run the circuit on ngspice and see the voltage on a net over time. Pick
the nets to probe (up to six), or select one on the schematic and choose Probe. Rails take their voltage from their
name (5V, +3V3, +12V, VBUS); give VCC, VIN and other rails one in the card. Drive a net to put a square wave, a sine
wave or a steady voltage on it, such as a switch's or a sensor's, and set how long the run lasts. Run draws each probe
in its own colour. The settings are saved with the design.

Resistors, capacitors, inductors, potentiometers (at their middle), diodes, LEDs (by colour), zeners (by their
value), transistors, MOSFETs and batteries are simulated with typical models, close enough to see a filter settle or a
transistor switch an LED, not the makers' own. Chips, connectors and switches are left out and listed, so you can see
what the run ignores. The simulator downloads the first time you run it, about 5 MB.

## Script it

Choose Script to run JavaScript on the design: lay LEDs out in a ring, set every capacitor to one value, or write
a parts list for your supplier. Scripts read and change the design through `bc`:

- Read: `bc.parts()`, `bc.sheets()`, `bc.nets()`, `bc.board()`, `bc.erc()` and `bc.drc()`. Each gives a copy.
- Change the schematic: `bc.setValue(ref, value)`, `bc.setFitted(ref, false)`, `bc.setPartNumber(ref, { lcsc })`,
  `bc.addLabel(name, [x, y])`, `bc.wire([x, y], [x, y])`, `bc.place(ref, [x, y])` (a copy of a part) and
  `bc.renumber()`.
- Change the board: `bc.move(ref, [x, y], turn, side)`, `bc.addTrack(net, points)`, `bc.addVia(net, [x, y])`,
  `bc.setRule(rule, value)` and `bc.setNetClass(net, className)`.
- Show what it found: `bc.say(...)`, `bc.table(rows)` and `bc.file(name, text)`, which you can save.

Run shows what the script would change, in words and lit up on the view; nothing changes until you choose Keep,
which makes it one step you can undo. Scripts run in a sandbox: they can't reach the network or your files, and
stop after 10 s. Start from one of the starter plug-ins to see how they work.

Give a script a name and choose Save as a plug-in to keep it in Your plug-ins, with your parts and blocks, in your
account when you are signed in. Save the file saves it as a `.bcplugin.js` file to pass on; Open a file opens one.

## See it in 3D

Press 3. The board stands in your model as a step on the timeline, with a simple body for each part, so you can
check that it fits its case, that a connector lines up with its opening and that screws meet their holes. The
board's copper and silkscreen are drawn on its faces. Change the board and the model follows.

To see the bare board, as the board house will make it, right-click the view (or open the view cube's menu) and
untick **Show the board's components**. Every part steps aside and the copper and silkscreen are left. Tick it again
to bring the parts back. It changes what you see, not the files you order.

![The sample board in the model, on its printed base](images/electronics-board-3d.png)

## Order it

Choose Order in the PCB view. [Ordering a board](electronics-ordering.md) goes through it step by step for PCBWay
and JLCPCB. For PCBWay the card fills in their order form for you: each field, with the value to pick. It can also make a panel of several boards, save an assembly drawing of each side, and save the whole
board as one IPC-2581 file for an assembler that asks for one.

## Test it

When the boards arrive, choose **Test the board** in the PCB view, or from the Order card.

1. **Check the voltages.** The card lists each supply the design makes, what it should read and where to put the red
   probe, with the black probe on ground. Do this with nothing plugged in, before anything else. **Add test points**
   puts a small pad on each supply and on ground, near its own pads, so a probe has somewhere to land: route them, or
   press Lay it out again.
2. **Run the tests.** Save the script and open it in Thonny on the board's Raspberry Pi Pico, RP2040, RP2350 or
   ESP32, running MicroPython. It tries each thing in turn on the pins the board really joins it to: the board's own
   LED, colour LEDs, LEDs, buttons and switches, buzzers, I2C sensors (it looks for each one at its address), distance
   and temperature sensors, knobs, then servos and motors last. Each test tells you what to do and asks what you saw,
   and the end lists what passed.

A pin the card can't tell the job of is listed as not tested, with where it goes, rather than guessed at. Arduino Unos
and Nanos and Raspberry Pi HATs get the voltages but no script yet.

## Bring a design in, or take it out

- **Open project**, in the schematic's tools, opens a KiCad project (.kicad_sch, .kicad_pcb, .kicad_pro) or an Eagle
  or Fusion Electronics schematic and board (.sch, .brd). You see what was found and what did not come across before
  it replaces the design you have. Undo brings yours back.
- **Export**, KiCad, saves the whole design as a KiCad project in a zip: every sheet, the board and a library of the
  parts you used. Your work is never locked in.

## Keys

| | Schematic | PCB |
| --- | --- | --- |
| Views | 0 pieces, 1 schematic, 2 PCB, 3 model | the same |
| Place | P Components | Shift+P Components, drag a part |
| Join | W wire, L net label, J junction, Q not connected | W route, V via, L swap side, / bend the other way |
| Add | | H hole, T text, P pour |
| Change | R rotate, X mirror, Del delete, Ctrl+D duplicate | R rotate, X flip side, K lock, Del delete |
| Check | E rules check, T parts table, Simulate in the tools | E board check, B board setup |
| View | F fit, Ctrl+F find | F fit, M measure, Ctrl+F find |

On a Mac, Ctrl is Cmd. Press ? in the app for every shortcut.

## What it does not do yet

Boards have two, four or six copper layers, with our own usual builds and not a board house's. Autoroute routes simple boards and does not push tracks aside. Push moves tracks, not vias or parts. A model holds
one board. Part bodies in 3D are simple shapes, not the makers' own models. Part numbers for assembly are typed in,
not looked up. The developer notes in [electronics.md](electronics.md) list the rest.
