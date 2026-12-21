---
title: Make a motor shield for an Uno
course: Learn BetterCad
lesson: 18
minutes: 15
start: none
answer: samples/motor-shield.bcad
---

# Make a motor shield for an Uno

You will make a board that plugs onto an Arduino Uno and drives two motors, and finish with the files PCBWay needs
to make it. A shield has to match the Uno to a fraction of a millimetre, so you start from the standard and
BetterCad places the outline, the headers and the holes for you. It takes about 15 minutes.

The steps are written for the lesson player (#239): each `##` heading is a step, `bettercad:` links open a tool, and
the comment under a step says how the player knows it is done. Until the player is built, read it as a page and
follow along in the app.

## Say what it plugs into

Choose the [Electronics](bettercad:tab/electronics) tab, then Schematic. On the empty sheet choose Start a shield or
HAT, and under What the board plugs into pick An Arduino Uno (a shield).

The Uno's headers arrive on the sheet as one part, A1, with every pin named. That part stands in for the
microcontroller: the Uno is the brain, so a shield needs none of its own. The board now has the Uno's outline, both
header rows and four holes, and the card says they are locked to the standard.

<!-- done: standard arduino-uno-shield -->

## Add the motor driver

Press P for [Components](bettercad:tool/electronics.components) and choose Blocks. From the Motors shelf pick Two DC
motors (DRV8833), choose Place and click to the right of the headers.

<!-- done: blocks drv8833 -->

## Join it

Pick the block and choose Join it for me on its card. It lists what it will join before it does anything:

- the four inputs, AIN1, AIN2, BIN1 and BIN2, each to a pin that can pulse (D3, D5, D6, D9, D10 or D11), because a
  motor's speed is set by pulsing
- SLEEP to a plain pin, so your sketch can turn the driver off

It also says what it leaves for you. D0 and D1 are never used: the Uno needs them for USB. Choose Join them.

Then give the motors their power. Join the block's VM to the Uno's VIN, with Connect to… beside VM or with a wire.
VIN is the supply you plug into the Uno's power jack, before its regulator, so the motors do not pull their current
through the Uno's 5 V pin.

<!-- done: joined drv8833.VM A1.VIN -->

## Add the motors

Place two DC motors (type "motor" in Components). Wire the first to A+ and A- on the driver and the second to B+
and B-. On the board each one is a two pin header your motor's leads plug into.

<!-- done: part motor-dc motor-dc -->

## Check it

Press E for the [rules check](bettercad:tool/electronics.checks). It lists the Uno pins you are not using. Choose
Mark not connected on that line to say they are open on purpose. The check should now have nothing left.

<!-- done: checks clean -->

## Push it to the board and lay it out

Choose Push to PCB, then press 2 for the [PCB](bettercad:view/pcb). The parts land inside the shield's outline,
clear of the Uno's USB socket and power jack, which are drawn as dashed boxes.

Choose Autoroute, then Lay it out. It pours ground on both sides and routes every connection, the motor tracks
wider than the rest. Press E for the board check. One warning is worth reading: a short stretch of the motor supply
is thinner than its current asks for, where it has to reach the chip's fine pins. For small motors that is fine.

Try dragging the header part. It will not move: it is locked. If anything from the standard does get moved, the
board check says so and Put it back fixes it.

<!-- done: board routed -->

## See it on the Uno

Press 3 for the 3D view. The Uno sits under your shield, so you can see that the headers line up and nothing on your
board touches it.

<!-- done: view 3d -->

## Save the files for PCBWay

In the PCB view choose Order. PCBWay is picked first. The card shows what is ready, fills in PCBWay's order form
for this board, and Save the files gives you one zip with the Gerber files and that form.
[Ordering a board](../electronics-ordering.md) walks through the upload.

<!-- done: order saved -->

Compare with the sample: on an empty schematic choose Start a shield or HAT, then Open a motor shield for an Uno.
