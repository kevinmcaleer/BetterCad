# Ordering a board

How to get from a finished layout to a board in the post. BetterCad saves the files a board house asks for, named
and laid out the way that house reads them. It does not upload anything or place an order: you do that on the
house's own site, where you also see the price and their preview before you pay.

What each house asks for was read from its own help pages on 24 November 2026, and PCBWay's sample centroid file
and order form on 20 and 21 December 2026 (the pages are listed at the end).
Board houses change their pages. If a file is refused, check the page and tell us with Help, Report a problem.

## 1. Check the board

In the PCB view, press E for the board check and clear every error. The order card will tell you the same thing,
but it is quicker to fix problems while you are looking at the board.

## 2. Open Order

Choose Order in the PCB view's tools.

![Order the board](images/electronics-order.png)

- **Board house.** Pick PCBWay or JLCPCB. Any board house gives plain names and every column, for anyone else. The
  card opens on the house you picked last time.
- **The order form (PCBWay).** Each field of PCBWay's order form by its own name, with the value to pick for this
  board: board type, size, layers, thickness, min track/spacing, min hole size, solder mask, silkscreen, via process
  and finished copper. Where the form cannot give exactly what the board has (a thickness it does not list, a hole
  smaller than it offers), the line says so and gives the nearest. Copy the order form copies it as text; it is
  also saved with the files. Quantity and surface finish are yours to choose.
- **The facts (other houses).** Size, layers, thickness, smallest track, smallest gap and smallest hole. These are
  the numbers an order form asks for; type them in as you see them here.
- **The checklist.** The board check is clean, the outline is closed, the pours are filled, and every part has what
  that house needs to fit it. Only an open outline or pours that run into each other stop you saving. A missing part
  number matters only if the house is fitting the parts for you: for a bare board, carry on.
- **Order a panel of boards.** Rows and columns of the same board on one panel, joined by tabs (a milled gap,
  bridged, with a row of small holes to snap along) or V-cuts (a groove scored along straight lines; for
  rectangular boards only), with rails along the top and bottom. The size shown is then the panel's. Tell the
  board house it is a panel you made, and how the boards are joined: the tab and rail sizes are our own usual
  ones, so check them against the house's panel rules.
- **Parts lists as.** CSV or XLSX. Both houses take either.

## 3. Look at the files

Choose Preview the files. This draws the Gerber and drill files that were just written, not the design, so what you
see is what the house will read. Look from the top and from the bottom, tick layers on and off, and use Measure
between two points if you want to check a size. Text on the silkscreen is drawn here as it will be printed.

![The preview, drawn from the files](images/electronics-order-preview.png)

## 4. Save the files

Choose Save the files. You get one zip named for the board and the house, with these in it:

| File | What it is | Who needs it |
| --- | --- | --- |
| `<name>-gerbers.zip` | The Gerber files, one a layer (copper, solder mask, paste and silkscreen for both sides, and the outline), and the drill files for plated and bare holes | Every order |
| `<name>-bom` (.csv or .xlsx) | The parts list: one row for each kind of part | Assembly only |
| `<name>-cpl` or `<name>-centroid` (.csv or .xlsx) | The pick and place list: where each part's middle is, which side it is on and how far it is turned | Assembly only |
| `<name>-pcbway-order-form.txt` | PCBWay's order form, filled in for this board | You, while you fill in the form |

Inside `<name>-gerbers.zip`, beside the layers and drill files, is `<name>.ipc`: an IPC-D-356 netlist. It lists every
pad and via with the net it belongs to. A board house tests bare boards against it with probes, so a short or a
break shows even if the copper files themselves were wrong. You do nothing with it; it is there for them. A panel
has none, because the list is for one board.

Unzip the outer zip once. Leave `<name>-gerbers.zip` zipped: that is the file you upload.

![Which file goes where, for JLCPCB and for PCBWay](images/electronics-ordering-files.svg)

The picture is a drawing of which file goes where, not a copy of either house's page.

## 5. Upload: JLCPCB

Their site leads you through the order. This is which file goes where:

1. Go to [jlcpcb.com](https://jlcpcb.com/) and start an order. Where it asks for your Gerber file, upload
   `<name>-gerbers.zip`.
2. Check the size and layers it reads against the facts on the order card.
3. For a bare board, that is every file they need.
4. For assembly, it asks for two more files. `<name>-bom` is the BOM and `<name>-cpl` is the CPL, their name for
   the pick and place file.
5. JLCPCB finds parts by the JLCPCB or LCSC part number ("C25804") on each row of the parts list. Add the numbers
   in the parts table before you save the files (Open the parts list, on the order card).
6. **Check their placement preview before you pay.** JLCPCB shows where it will put each part. Their pages do not
   say where positions are measured from or how parts on the bottom are turned, so look at every part there, and at
   pin 1 of each chip and the stripe of each diode.

The parts list has the columns Comment, Designator, Footprint and LCSC Part #. The pick and place list has
Designator, Mid X, Mid Y, Layer (Top or Bottom) and Rotation, in millimetres, turned anticlockwise.

## 6. Upload: PCBWay

Their site leads you through the order too. This is which file goes where:

1. Open [PCBWay's order form](https://www.pcbway.com/orderonline.aspx) (the order card has the link). Go down the
   form with the order form sheet beside it, picking the value shown for each field, and upload
   `<name>-gerbers.zip` as the Gerber file.
2. For a bare board, that is every file they need.
3. For assembly, `<name>-bom` is the BOM and `<name>-centroid` is the centroid (pick and place) file. PCBWay asks
   for Gerbers with at least silkscreen, copper and solder paste layers for assembly; the zip has them.
4. The parts list needs a part number for each row, and for an order where PCBWay buys the parts, the manufacturer
   and the manufacturer's part number as well. Many are filled in for you (see Suggested part numbers, below); fill
   in the rest in the parts table before you save the files.

The parts list is laid out as PCBWay's sample workbook: Item #, Designator, Qty, Manufacturer, Mfg Part #,
Description / Value, Package/Footprint, Type (SMD or thru-hole) and Your Instructions / Notes, with a star on the
headings their sample stars. Their sample has no column for a distributor's number, so an LCSC number goes in the
notes column ("LCSC C17414"). The centroid file is laid out as PCBWay's own sample: Designator, Footprint,
Mid X, Mid Y, Ref X, Ref Y, Pad X, Pad Y, TB, Rotation and Comment. Places are in thousandths of an inch with "mil"
after each number, as the sample has them. Mid is the part's middle, Ref is the footprint's own origin, Pad is pad 1,
and TB is T for the top or B for the bottom. It lists surface mount parts only.

## Suggested part numbers

Many parts come with a part to buy already: the maker, the maker's part number and the LCSC number. They show in the
parts table marked Suggested, and go into the parts list as they are.

- Chips, connectors and other named parts from the library carry the number for their package, where we have read
  one: the regulators, chargers, drivers and transistors the circuit blocks use, among others.
- Everyday resistors, capacitors and 0603 LEDs take a common part of the same value and package: a 10 kΩ 0603
  resistor, a 100 nF 0603 capacitor.

Each number was read from the part's own page on jlcpcb.com, and the page and the day are kept beside it in
`packages/electronics/library/starter.manifest.json` and `packages/electronics/src/fab/common.json`. A suggestion is a
part that fits the footprint and the value. Whether it suits your circuit (its voltage, its power, its tolerance) is
still yours to check: the parts table says what each common part is rated for. Type over a number to use another
part; your number is never mixed with the suggested one.

Not every part has a suggestion yet. Pin headers, modules such as the Pico, coils and large capacitors still show in
the checklist as having no part number.

## Before you order

- Order the smallest quantity first. Five boards from either house cost little, and the first board always teaches
  you something.
- Parts on the bottom, and parts whose library drawing is turned differently from the tape they come on, are where
  assembly goes wrong. A component can carry its own correction (a turn and a shift used only in the pick and place
  file) so you fix it once.
- Keep the zip you uploaded with the model. Save the model too: its timeline holds the board as you ordered it.

## What is not checked yet

Nobody has yet uploaded these files to either house and gone through to the quote. The Gerber and drill files are
tested by reading them back and by comparing them with what KiCad writes for the same board, and the parts lists
follow the houses' pages, but the pages do not give exact headings for every column or say how bottom parts are
turned. PCBWay's centroid file and parts list now follow their sample files. The netlist is tested by reading it back against
the board, not yet by a board house's tester. The steps above say which file goes where and no more, because the
click by click of each site was not on the pages we read. The picture in step 4 is our own drawing; screenshots of the
houses' own upload pages will be added after a real order. Treat a first order as the test.

## Where the houses' needs were read

- JLCPCB: [How to generate the BOM and centroid file from KiCad](https://jlcpcb.com/help/article/how-to-generate-the-bom-and-centroid-file-from-kicad)
  and [Pick and place file for PCB assembly](https://jlcpcb.com/help/article/pick-place-file-for-pcb-assembly), read
  24 November 2026.
- PCBWay: [Assembly file requirements](https://www.pcbway.com/assembly-file-requirements.html), read 24 November
  2026; [their sample centroid file](https://www.pcbway.com/img/images/pcbway/a-sample-of-PCBWay-Centroid-File.txt),
  read 21 December 2026; [their sample BOM workbook](https://www.pcbway.com/img/images/pcbway/Sample_BOM_PCBWay.xlsx),
  read 21 December 2026; and [their order form](https://www.pcbway.com/orderonline.aspx), read 20 December 2026.

The same list, with the date, is in `packages/electronics/src/fab/houses.json`, which is what the order card uses.
