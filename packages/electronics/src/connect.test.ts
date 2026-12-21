import { describe, expect, it } from "vitest";
import { buildBlock, placeBlock } from "./blocks";
import { lookup } from "./blocks.test";
import { joinAll, joinI2c, joinPoint, pointsJoined, suggestTargets } from "./connect";
import { placePart } from "./edit";
import { STARTER_BLOCKS } from "./library/blocks";
import { emptyDesign } from "./model";
import { netlist } from "./nets";

const spec = (id: string) => STARTER_BLOCKS.find((b) => b.id === id)!;
/** A Pico on the left and a block on the right. */
function picoAnd(id: string) {
  const pico = placePart(emptyDesign(), "sh1", lookup("pico")!, { x: 0, y: 0 });
  const placed = placeBlock(pico.design, "sh1", buildBlock(spec(id), lookup), [60, 40]);
  const sheet = placed.design.sheets[0]!;
  const g = sheet.groups![0]!;
  const point = (name: string) => g.block!.points.find((p) => p.name === name)!;
  return { d: placed.design, g, point, pico: pico.part.id };
}

describe("hooking a block up (#770)", () => {
  it("offers a Pico's I2C pins for a Qwiic socket's SDA and SCL, best first", () => {
    const { d, g, point } = picoAnd("qwiic");
    const sda = suggestTargets(d, "sh1", g.id, point("SDA").label);
    expect(sda[0]).toMatchObject({ kind: "pin", name: "GPIO0" });
    expect(sda.slice(0, 6).map((t) => t.name)).toEqual(["GPIO0", "GPIO2", "GPIO4", "GPIO6", "GPIO8", "GPIO10"]);
    expect(suggestTargets(d, "sh1", g.id, point("SCL").label)[0]!.name).toBe("GPIO1");
    expect(suggestTargets(d, "sh1", g.id, point("3V3").label)[0]!.name).toBe("3V3");
  });

  it("joins SDA and SCL on one bus with Join all I2C, and the nets follow", () => {
    const { d, g, point, pico } = picoAnd("qwiic");
    const { design, joined } = joinI2c(d, "sh1", g.id);
    expect(joined).toEqual(["SDA to P1 GPIO0", "SCL to P1 GPIO1"].map((t) => t.replace("P1", design.parts.find((p) => p.id === pico)!.ref)));
    const nl = netlist(design);
    expect(nl.of.get(`${pico}:1`)).toBe("QW1.SDA");
    expect(nl.of.get(`${pico}:2`)).toBe("QW1.SCL");
    const sheet = design.sheets[0]!;
    const state = pointsJoined(sheet, sheet.groups![0]!);
    expect(state.filter((p) => p.joined).map((p) => p.point.name)).toEqual(["SDA", "SCL", "GND"]);
    expect(point("SDA").required).toBe(true);
  });

  it("suggests another block's power out for a power in, the same voltage first", () => {
    const reg = placeBlock(emptyDesign(), "sh1", buildBlock(spec("reg-3v3-linear"), lookup), [0, 0]);
    const both = placeBlock(reg.design, "sh1", buildBlock(spec("qwiic"), lookup), [80, 0]);
    const sheet = both.design.sheets[0]!;
    const qw = sheet.groups![1]!;
    const v = qw.block!.points.find((p) => p.name === "3V3")!;
    const [best] = suggestTargets(both.design, "sh1", qw.id, v.label);
    expect(best).toMatchObject({ kind: "point", text: "3.3 V regulator: 3V3" });
    const joined = joinPoint(both.design, "sh1", [sheet.labels.find((l) => l.id === v.label)!.x, sheet.labels.find((l) => l.id === v.label)!.y], best!.at);
    const nl = netlist(joined);
    expect(nl.nets.find((n) => n.names.includes("QW1.3V3"))!.names).toContain("REG1.3V3");
  });
  it("goes round the part to a pin on its far side, and never shorts two nets on the way (#946)", () => {
    // The motor driver sits to the right of the Pico, and Join it for me picks pins on the Pico's left.
    const { d, g, pico } = picoAnd("drv8833");
    const before = netlist(d);
    const q = joinAll(d, "sh1", g.id);
    expect(q.joined.length).toBeGreaterThan(3);
    const nl = netlist(q.design);
    // Each signal has its own net with one Pico pin on it, and ground has gained nothing.
    const ground = (n: typeof nl) => n.nets.find((x) => x.names.includes("GND"))!.pins.length;
    expect(ground(nl)).toBe(ground(before));
    for (const name of ["MD1.AIN1", "MD1.AIN2", "MD1.BIN1", "MD1.BIN2"]) {
      const net = nl.nets.find((x) => x.names.includes(name))!;
      expect(net.names, name).toEqual([name]);
      expect(net.pins.filter((p) => p.part === pico)).toHaveLength(1);
    }
  });

  it("Join it for me: I2C as a pair, a single-voltage supply and the signals a block needs, each to a free pin (#943)", () => {
    const { d, g, pico } = picoAnd("qwiic");
    const ref = d.parts.find((p) => p.id === pico)!.ref;
    const q = joinAll(d, "sh1", g.id);
    expect(q.joined).toEqual([`SDA to ${ref} GPIO0`, `SCL to ${ref} GPIO1`, `3V3 to ${ref} 3V3`]);
    expect(q.left).toEqual([]);
    // A motor driver after it takes the next free pins, not the ones I2C is on.
    const motors = placeBlock(q.design, "sh1", buildBlock(spec("drv8833"), lookup), [60, -80]);
    const m = joinAll(motors.design, "sh1", motors.group!);
    expect(m.joined).toEqual(["SLEEP", "AIN1", "AIN2", "BIN1", "BIN2"].map((name, i) => `${name} to ${ref} GPIO${i + 2}`));
    const nl = netlist(m.design);
    expect(new Set(["1", "2", "4", "5", "6", "7", "9"].map((pin) => nl.of.get(`${pico}:${pin}`))).size).toBe(7);
  });

  it("Join it for me leaves what has no one clear place, and says why", () => {
    const { d, g } = picoAnd("drv8833");
    const left = Object.fromEntries(joinAll(d, "sh1", g.id).left.map((l) => [l.name, l.why]));
    // A motor supply takes a range, so it is not put on the Pico's 3.3 V.
    expect(left.VM).toMatch(/^It takes .* V, so choose which supply powers it\.$/);
    expect(left["A+"]).toMatch(/the thing the block drives/);
    expect(left.FAULT).toMatch(/optional/);
    const usb = picoAnd("usb-c-power");
    const r = joinAll(usb.d, "sh1", usb.g.id);
    expect(r.joined).toEqual([]);
    expect(r.left.find((l) => l.name === "D+")!.why).toMatch(/USB data/);
  });

  it("Join it for me joins a point to the one point another block names the same way (#982)", () => {
    // A driver's A+ goes to the terminal's A+, never its A-.
    let d = placeBlock(emptyDesign(), "sh1", buildBlock(spec("drv8833"), lookup), [0, 0]).design;
    d = placeBlock(d, "sh1", buildBlock(spec("motor-terminals"), lookup), [120, 0]).design;
    const mt = d.sheets[0]!.groups![1];
    const r = joinAll(d, "sh1", mt!.id);
    expect(r.joined.sort()).toEqual([
      "A+ to Two DC motors (DRV8833): A+",
      "A- to Two DC motors (DRV8833): A-",
      "B+ to Two DC motors (DRV8833): B+",
      "B- to Two DC motors (DRV8833): B-",
    ]);
    const nl = netlist(r.design);
    expect(nl.nets.find((n) => n.names.includes("MT1.A1"))?.names).toContain("MD1.AOUT1");
    expect(nl.nets.find((n) => n.names.includes("MT1.A2"))?.names).toContain("MD1.AOUT2");
    // A USB-C socket's D+ and D- go to a microcontroller block's.
    let u = placeBlock(emptyDesign(), "sh1", buildBlock(spec("rp2350a-core"), lookup), [0, 0]).design;
    u = placeBlock(u, "sh1", buildBlock(spec("usb-c-power"), lookup), [200, 0]).design;
    const usb = u.sheets[0]!.groups!.find((g) => g.block!.tag === "USB1")!;
    expect(joinAll(u, "sh1", usb.id).joined).toEqual(["D+ to RP2350A microcontroller: D+", "D- to RP2350A microcontroller: D-"]);
  });

  it("Join it for me puts analogue and serial signals on pins that can do them", () => {
    const adc = picoAnd("battery-monitor");
    expect(joinAll(adc.d, "sh1", adc.g.id).joined[0]).toMatch(/^ADC to \w+ GPIO26_ADC0$/);
    const uart = picoAnd("uart-header");
    expect(
      joinAll(uart.d, "sh1", uart.g.id)
        .joined.slice(0, 2)
        .map((t) => t.replace(/ to \w+ /, " to ")),
    ).toEqual(["TX to GPIO0", "RX to GPIO1"]);
  });

  it("Join it for me never joins a 5 V output to a pin that takes 3.3 V", () => {
    const { d, g } = picoAnd("qwiic");
    const sheet = d.sheets[0]!;
    const groups = sheet.groups!.map((x) =>
      x.id === g.id
        ? {
            ...x,
            block: {
              ...x.block!,
              points: [
                ...x.block!.points.filter((p) => p.kind === "ground"),
                { ...x.block!.points[0]!, name: "OUT", kind: "signal-out" as const, volts: "5 V", required: true },
              ],
            },
          }
        : x,
    );
    const five = { ...d, sheets: [{ ...sheet, groups }] };
    const r = joinAll(five, "sh1", g.id);
    expect(r.joined).toEqual([]);
    expect(r.left[0]!.why).toMatch(/level shifter/);
  });
});
