# Common circuit board mistakes

The mistakes that most often stop a first robot board from working, and how BetterCad looks for each. Where a rule
can prove a mistake, a rule finds it. Where it takes judgement, Ask AI reads the circuit and says what it thinks.
Ask AI runs this whole list after it builds a board and tells you which are fine, which it fixed and which need you.

This page is written from `packages/electronics/src/mistakes.ts`. To add a mistake, add an entry there.

## 1. No decoupling capacitor by a chip

A chip draws short bursts of current, and without a small capacitor right at its supply pin the voltage dips and it resets or misreads.

- **How it is found:** The design check, then the board check.
- **The fix:** Put a 100 nF capacitor from each supply pin to ground, within a few millimetres of the pin.

## 2. Missing I2C pull-ups

I2C lines are only ever pulled low, so with no resistors pulling them up the bus never reads high and nothing answers.

- **How it is found:** The schematic check.
- **The fix:** Add one pair of pull-up resistors to 3.3 V on SDA and SCL. One pair for the whole bus.

## 3. Two I2C parts with one address

Every part on an I2C bus needs its own address. Two with the same one both answer at once, and neither can be read.

- **How it is found:** The schematic check.
- **The fix:** Put one of them on the microcontroller's other I2C bus, or change one part's address with its address pin.

## 4. Floating inputs and enable pins

An input joined to nothing picks up noise, so an enable or sleep pin left open turns its chip on and off at random.

- **How it is found:** The schematic check.
- **The fix:** Join every enable, sleep and reset pin to a microcontroller pin, or tie it high or low with a resistor.

## 5. No reverse-battery protection

A battery plugged in backwards puts the full voltage the wrong way across every chip, and most die at once.

- **How it is found:** The design check.
- **The fix:** Add the Reverse battery protection piece between the battery and the rest of the board.

## 6. A regulator asked for too much current

A regulator asked for more than it gives overheats, shuts down or sags, and the microcontroller resets when the motors start.

- **How it is found:** The schematic check.
- **The fix:** Use a stronger supply, or feed the motors and servos from the battery and keep the regulator for the logic.

## 7. A regulator with too little headroom

A linear regulator needs its input about 1 V above its output, so 3.3 V from a nearly flat single LiPo cell drops out.

- **How it is found:** The schematic check, then ask AI reading the circuit.
- **The fix:** Feed it from a higher voltage, or use a low-dropout or switching regulator that suits the battery.

## 8. A microcontroller board fed the wrong way

A board's input pin takes a set range, and its USB power pin is live only with a cable in. Feed it wrongly and the robot works on the bench and stops on its battery.

- **How it is found:** A check of its own.
- **The fix:** Join a supply inside the range to the board's input pin, and feed 5 V pieces from a 5 V supply piece, not from the board's USB power pin.

## 9. A track too thin for its current

A thin track carrying motor current heats up and drops voltage, and in the worst case burns through.

- **How it is found:** The board check.
- **The fix:** Widen the track. Lay it out again does this for every net that carries current.

## 10. Motor current sharing a thin ground with the logic

Motor current returning through the same thin ground as a sensor lifts that ground, so readings jump whenever a motor runs.

- **How it is found:** Ask AI reading the circuit.
- **The fix:** Pour ground on both sides, and bring the motor driver's ground straight back to the supply.

## 11. No bulk capacitor by servos or motors

A servo starting to move draws a burst the supply cannot give at once, and the dip resets the microcontroller.

- **How it is found:** Ask AI reading the circuit.
- **The fix:** Add a 470 µF capacitor across the servo or motor supply, next to its connector.

## 12. 5 V into a 3.3 V pin

A 3.3 V microcontroller pin is not built for 5 V, and a 5 V signal into it can damage the pin or the whole chip.

- **How it is found:** The schematic check, then ask AI reading the circuit.
- **The fix:** Add a level shifter or a two-resistor divider on the signal, or use the 3.3 V version of the part.

## 13. Crystal or USB lines routed long or apart

USB's two data lines and a crystal's two lines only work when short and kept together; long or uneven ones give a device that will not connect.

- **How it is found:** The board check, then ask AI reading the circuit.
- **The fix:** Move the connector or crystal next to its chip, and route the pair together before anything else.

## 14. A connector not at the board's edge

A socket in the middle of the board cannot take its plug once the board is in its case, or the cable lies across other parts.

- **How it is found:** The board check.
- **The fix:** Move the socket to the nearest edge, facing out.

## 15. No mounting holes

A board with nowhere for a screw ends up held by tape or its own wires, and a robot shakes it loose.

- **How it is found:** The board check.
- **The fix:** Add M3 holes in the corners with the Hole tool, clear of tracks.

## 16. No test points on the supplies

When a new board does not work, the first thing to measure is each supply, and without a pad to probe you are poking at chip pins.

- **How it is found:** A check of its own.
- **The fix:** Open Test the board and choose Add test points.

## 17. Silkscreen over pads, or too small to print

Ink over a pad is cut away, and text below the board house's smallest size prints as a smudge, so the label you need is gone.

- **How it is found:** The board check.
- **The fix:** Open Silkscreen and choose Tidy, and make small text at least 1.4 mm.

## 18. A part with no part number to order

The board house fits parts by their number, so a part without one is left off the board or holds up the order.

- **How it is found:** The schematic check, then a check of its own.
- **The fix:** Open the parts table and give the part a maker's number or an LCSC number.
