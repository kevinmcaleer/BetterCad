---
title: Build a two-wheel robot board from pieces
course: Learn BetterCad
lesson: 19
minutes: 10
start: none
answer: none
---

# Build a two-wheel robot board from pieces

You will make the board for a small two-wheel robot: a Raspberry Pi Pico 2, a driver for two motors, a distance
sensor and USB-C power. You never draw a wire. Each part of the robot is a piece, each piece says what it gets and
what it gives, and BetterCad draws the schematic underneath as you go. It takes about 10 minutes.

The steps are written for the lesson player (#239): each `##` heading is a step, `bettercad:` links open a tool, and
the comment under a step says how the player knows it is done. Until the player is built, read it as a page and
follow along in the app.

## Open the Pieces stage

Add `#/jigsaw` to BetterCad's address. Jigsaw opens on the Pieces stage with only the board tools on the top bar.
In BetterCad itself, choose the [Electronics](bettercad:tab/electronics) tab and press 0.

On the left is the shelf of pieces. In the middle are the pieces on your board, none yet. On the right are Left to
do, Power and Pins.

<!-- done: view pieces -->

## Add the brain

Choose Add a Raspberry Pi Pico 2. The microcontroller runs your program and shares out its pins to the other
pieces.

<!-- done: part pico-2 -->

## Add the motors

On the shelf choose Motors, then Add on Two DC motors (DRV8833). Its card appears, and the note under Left to do
says it joined five of its points: the four that set each motor's direction and speed, and the one that wakes the
driver. Pins now lists which pin went where.

Left to do has one line: Two DC motors (DRV8833) needs VM joined (2.7 to 10.8 V, 2.4 A). VM is the motors' own
supply. Nothing on the board gives that much yet, so the line offers pieces that would.

<!-- done: blocks drv8833 -->

## Give the motors their power

Choose Add USB-C power in on that line. The piece arrives, and the line now offers Join to USB-C power in. Choose
it. Look at Power: USB-C power in is asked for 2.4 A of the 3 A it gives.

<!-- done: joined drv8833.VM usb-c-power.5V -->

## Add the distance sensor

On the shelf choose Sensors and signals, then Add on Ultrasonic sensor header (HC-SR04). Its two signal pins join
by themselves. Left to do asks for its 5 V and offers the supplies already on the board. Choose Join to USB-C power
in.

Left to do now says Nothing. Every piece has what it needs.

<!-- done: blocks ultrasonic-header -->

## See the schematic it drew

Press 1. This is the real schematic of the same circuit: every resistor, capacitor and chip inside each piece, and
the joins you made. Press 0 to come back.

<!-- done: view schematic -->

## Make the board

Choose Make the board under Left to do. A card lists what will go on the board. Choose Make the board on it.

The PCB view opens with every part inside the outline. On the Autoroute card choose Lay it out: it pours ground on
both sides and routes every connection, the motor tracks wider than the rest.

<!-- done: board routed -->

## Look at it in 3D

Press 3. To see the bare board, open the view cube's menu and turn off Show the board's components.

<!-- done: view 3d -->

## Get the code

Press 0 for Pieces. Under Pins, Save pins.py saves every piece's pins by name, such as `MD1_AIN1`. Save a starter
program saves `main.py`, a short MicroPython program that drives the motors for a second and prints the distance
the sensor reads. Put both files on the Pico with Thonny when your board arrives.

<!-- done: code saved -->

Want to skip the clicks? At the top of the shelf, type what your robot has and choose Build it with AI. And to look
round a finished board first, choose Open a robot made from pieces while the stage is empty.
