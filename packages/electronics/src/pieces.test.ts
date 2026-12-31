import { describe, expect, it } from "vitest";
import { buildBlock, placeBlock } from "./blocks";
import { lookup } from "./blocks.test";
import { joinAll, joinPoint } from "./connect";
import { placePart } from "./edit";
import { STARTER_BLOCKS } from "./library/blocks";
import { emptyDesign, type ElectronicsDesign } from "./model";
import { netlist, placedPins } from "./nets";
import { pointsJoined } from "./points";
import { busOf, piecesOf, pinsOf, railsOf, removePiece, suppliesFor, toDo } from "./pieces";

const spec = (id: string) => STARTER_BLOCKS.find((b) => b.id === id)!;
/** A Pico with blocks set down beside it, each joined where it has one clear place to go. */
function board(...ids: string[]): ElectronicsDesign {
  let d = placePart(emptyDesign(), "sh1", lookup("pico")!, { x: 0, y: 0 }).design;
  ids.forEach((id, i) => {
    const placed = placeBlock(d, "sh1", buildBlock(spec(id), lookup), [80 + i * 70, 40]);
    d = joinAll(placed.design, "sh1", placed.group!).design;
  });
  return d;
}
const piece = (d: ElectronicsDesign, name: RegExp) => piecesOf(d).find((p) => name.test(p.name))!;

describe("a design as pieces (#1081)", () => {
  it("lists the module first, then each block with what it gets and gives", () => {
    const d = board("qwiic", "drv8833");
    const all = piecesOf(d);
    expect(all.map((p) => p.kind)).toEqual(["module", "block", "block"]);
    const q = piece(d, /Qwiic/);
    expect(q.gets.map((l) => l.name)).toEqual(expect.arrayContaining(["3V3", "SDA", "SCL"]));
    const m = piece(d, /DC motors/);
    expect(m.gives.map((l) => l.name)).toEqual(expect.arrayContaining(["A+", "A-", "B+", "B-"]));
    expect(m.gets.find((l) => l.name === "VM")!.what).toBe("2.7 to 10.8 V, 2.4 A");
  });

  it("says which module pin a joined signal went to, and the module says who took each pin", () => {
    const d = board("qwiic");
    const sda = piece(d, /Qwiic/).gets.find((l) => l.name === "SDA")!;
    expect(sda.state).toBe("joined");
    expect(sda.to).toMatch(/GPIO\d+$/);
    const { used, total } = pinsOf(piecesOf(d), d);
    expect(total).toBeGreaterThanOrEqual(26);
    expect(used.map((u) => u.use)).toEqual(expect.arrayContaining([expect.stringMatching(/Qwiic.* SDA/), expect.stringMatching(/Qwiic.* SCL/)]));
  });

  it("leaves a motor supply open when nothing on the board gives it, and names blocks that would", () => {
    const d = board("drv8833");
    const vm = piece(d, /DC motors/).gets.find((l) => l.name === "VM")!;
    expect(vm.state).toBe("open");
    const item = toDo(d, piecesOf(d), STARTER_BLOCKS).find((t) => /VM/.test(t.text))!;
    expect(item.text).toBe("Two DC motors (DRV8833) needs VM joined (2.7 to 10.8 V, 2.4 A).");
    // 2.4 A is more than any pin of the Pico gives, so a supply block is what is missing.
    expect(item.fix).toBe("supply");
    expect(item.supplies.length).toBeGreaterThan(0);
  });

  it("offers the module's own 5 V for a small 5 V load", () => {
    const d = board("ultrasonic-header");
    const item = toDo(d, piecesOf(d), STARTER_BLOCKS).find((t) => /5V/.test(t.text));
    // Join it for me may have taken it to VBUS already; if not, VBUS is the choice.
    if (item) expect(item.choices.map((c) => c.name)).toEqual([expect.stringMatching(/ VBUS$/)]);
    else
      expect(
        piecesOf(d)
          .find((p) => /Ultrasonic/.test(p.name))!
          .gets.find((l) => l.name === "5V")!.state,
      ).toBe("joined");
  });

  it("names blocks that would feed a point when nothing on the board does", () => {
    // A boost wants 2 to 4.2 V: a battery, which no Pico pin gives.
    const d = board("boost-5v");
    const item = toDo(d, piecesOf(d), STARTER_BLOCKS).find((t) => /VIN/.test(t.text))!;
    expect(item.fix).toBe("supply");
    expect(item.supplies.length).toBeGreaterThan(0);
    for (const s of item.supplies) expect(spec(s.id).shelf).toBe("Power");
  });

  it("offers only supplies whose volts the point allows", () => {
    const five = suppliesFor({ kind: "power-in", what: "5 to 6 V, 4 A" }, STARTER_BLOCKS, 9).map((s) => s.id);
    expect(five).toContain("boost-5v");
    expect(five).not.toContain("reg-3v3-linear");
    expect(suppliesFor({ kind: "signal-in", what: "" }, STARTER_BLOCKS)).toEqual([]);
    // A battery socket's range is a cell's: the charger is made for it, a 3.3 V regulator is not.
    expect(suppliesFor({ kind: "power-in", what: "3 to 4.2 V", amps: 2 }, STARTER_BLOCKS).map((x) => x.id)).toEqual(["lipo-charger"]);
  });

  it("offers supplies that give enough current, a source before a regulator", () => {
    // 2.4 A of motors: not the 800 mA or 2 A regulators, though their 3.3 V would suit.
    const motors = suppliesFor({ kind: "power-in", what: "2.7 to 10.8 V", amps: 2.4 }, STARTER_BLOCKS, 9).map((s) => s.id);
    expect(motors.slice(0, 2)).toEqual(["usb-c-power", "battery-terminal"]);
    expect(motors).not.toContain("reg-3v3-linear");
    expect(motors).not.toContain("reg-3v3-buck");
    // Nothing gives 4 A at 5 V, so the strongest is the one offered.
    expect(suppliesFor({ kind: "power-in", what: "5 to 6 V", amps: 4 }, STARTER_BLOCKS, 9).map((s) => s.id)).toEqual(["usb-c-power"]);
  });

  it("joins servos to a boost on the board, then flags the boost as asked for too much", () => {
    // Four servos can ask 4 A of a boost that gives 1 A.
    let d = board("boost-5v", "servo-headers");
    const servos = piece(d, /servo/i);
    const item = toDo(d, piecesOf(d), STARTER_BLOCKS).find((t) => /V\+/.test(t.text))!;
    expect(item.fix).toBe("choose");
    const boost = item.choices.find((c) => /boost/i.test(c.name))!;
    d = joinPoint(d, "sh1", item.at!, boost.at);
    expect(piece(d, /servo/i).gets.find((l) => l.name === "V+")).toMatchObject({ state: "joined", to: "5 V boost from a LiPo" });
    expect(servos.gets.find((l) => l.name === "V+")!.state).toBe("open");
    expect(railsOf(d).find((r) => r.from.some((f) => /boost/i.test(f)))).toMatchObject({ gives: 1, asked: 4, over: true });
    expect(toDo(d, piecesOf(d), STARTER_BLOCKS).some((t) => t.fix === "none" && /gives 1 A and is asked for up to 4 A/.test(t.text))).toBe(true);
    expect(piece(d, /boost/i).gives.find((l) => l.kind === "power-out")!.state).toBe("over");
  });

  it("removes a piece with the wires that only went to it", () => {
    const base = board("qwiic");
    const d = board("qwiic", "ultrasonic-header");
    const g = d.sheets[0]!.groups!.find((x) => /Ultrasonic/.test(x.name))!;
    const after = removePiece(d, "sh1", g.id);
    expect(piecesOf(after).map((p) => p.name)).toEqual(piecesOf(base).map((p) => p.name));
    expect(after.parts.length).toBe(base.parts.length);
    const open = (x: ElectronicsDesign) => netlist(x).nets.reduce((n, net) => n + net.openEnds.length, 0);
    expect(open(after)).toBe(open(base));
    // The Qwiic socket is still joined.
    expect(piece(after, /Qwiic/).gets.find((l) => l.name === "SDA")!.state).toBe("joined");
  });

  it("marks bus lines, so a piece speaks I2C, serial or SPI and gives and gets the rest (#1082)", () => {
    expect(busOf({ name: "SDA", kind: "i2c-sda" })).toBe("I2C");
    expect(busOf({ name: "TX", kind: "signal-in", speaks: "uart-rx" })).toBe("serial");
    // A block placed before points said what they speak is read by its names.
    expect(busOf({ name: "RX", kind: "signal-out" })).toBe("serial");
    expect(busOf({ name: "CS", kind: "signal-in", speaks: "spi-cs" })).toBe("SPI");
    expect(busOf({ name: "ADC", kind: "signal-out", speaks: "analog-out" })).toBeUndefined();
    expect(busOf({ name: "AIN1", kind: "signal-in", speaks: "pwm-in" })).toBeUndefined();
    expect(busOf({ name: "3V3", kind: "power-in" })).toBeUndefined();
  });

  it("says in Left to do when the board is fed below what its input pin takes (#1095)", () => {
    const nano = placePart(emptyDesign(), "sh1", lookup("arduino-nano-esp32")!, { x: 0, y: 0 });
    const placed = placeBlock(nano.design, "sh1", buildBlock(spec("battery-terminal"), lookup), [90, 90]).design;
    const sheet = placed.sheets[0]!;
    const from = pointsJoined(sheet, sheet.groups!.at(-1)!).find((x) => x.point.name === "BAT+")!.at;
    const to = placedPins(placed).find((x) => x.part === nano.part.id && x.name === "VIN")!.at;
    const d = joinPoint(placed, "sh1", from, to);
    const list = toDo(d, piecesOf(d), STARTER_BLOCKS);
    expect(list.map((t) => t.text)).toContain(`Battery pack terminal gives 3 to 5.5 V, and ${nano.part.ref}'s VIN pin needs at least 6 V.`);
    expect(list.find((t) => /VIN pin/.test(t.text))!.fix).toBe("none");
  });
});
