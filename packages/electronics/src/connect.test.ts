import { describe, expect, it } from "vitest";
import { buildBlock, placeBlock } from "./blocks";
import { lookup } from "./blocks.test";
import { joinAll, joinI2c, joinPoint, pointsJoined, signalJob, speaksOf, suggestTargets } from "./connect";
import { placePart } from "./edit";
import { STARTER_BLOCKS } from "./library/blocks";
import { emptyDesign } from "./model";
import { netlist } from "./nets";
import {
  ARDUINO_NANO,
  ARDUINO_NANO_EVERY,
  ARDUINO_NANO_ESP32,
  ARDUINO_NANO_RP2040_CONNECT,
  ESP32_C3_DEVKITM_1,
  modulePin,
  moduleOf,
} from "./standards/modules";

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

  it("reads what a point speaks from its block, and from its name on a block placed before (#1082)", () => {
    // A serial header's TX is the microcontroller's TX: the piece listens there, and the join crosses back to TX.
    expect(speaksOf({ name: "TX", speaks: "uart-rx" })).toBe("uart-rx");
    expect(signalJob({ name: "TX", speaks: "uart-rx" })).toBe("uart-tx");
    // A sensor that sends on a point it calls DATA still gets the microcontroller's RX.
    expect(signalJob({ name: "DATA", speaks: "uart-tx" })).toBe("uart-rx");
    // No kind on the point: the names still say it, as before.
    expect(speaksOf({ name: "RX" })).toBe("uart-tx");
    expect(signalJob({ name: "ADC", note: "To an analogue pin" })).toBe("analogue-in");
    expect(signalJob({ name: "AIN1", note: "Motor A: a PWM pin" })).toBe("pwm");
    expect(signalJob({ name: "S1", note: "Servo 1 PWM" })).toBe("digital");
    expect(signalJob({ name: "CS", speaks: "spi-cs" })).toBe("digital");
    // Every starter block's serial, analogue and PWM point says what it speaks, so nothing rests on a name.
    for (const b of STARTER_BLOCKS)
      for (const p of b.points)
        if ((p.kind === "signal-in" || p.kind === "signal-out") && !/servo/i.test(`${p.name} ${p.note ?? ""}`))
          expect(p.speaks, `${b.id} ${p.name}`).toBe(speaksOf({ name: p.name, note: p.note }) ?? p.speaks);
  });

  it("Join it for me puts an SPI piece on one bus and a second piece on the same lines, each with its own CS (#1082)", () => {
    const one = picoAnd("spi-header");
    const first = joinAll(one.d, "sh1", one.g.id);
    const pins = Object.fromEntries(first.joined.map((t) => [t.slice(0, t.indexOf(" to ")), /GPIO(\d+)/.exec(t)?.[1]]));
    // Clock, data out and data in of the Pico's SPI0.
    expect(["2", "6", "18"]).toContain(pins.SCK);
    expect(["3", "7", "19"]).toContain(pins.SDI);
    expect(["0", "4", "16"]).toContain(pins.SDO);
    expect(pins.CS).toBeDefined();
    expect(first.left.filter((l) => l.name !== "3V3")).toEqual([]);
    // A second SPI piece shares the three lines and takes a chip select pin of its own.
    const two = placeBlock(first.design, "sh1", buildBlock(spec("spi-header"), lookup), [60, 100]);
    const g2 = two.design.sheets[0]!.groups!.find((g) => g.id !== one.g.id && g.block)!;
    const second = joinAll(two.design, "sh1", g2.id);
    const said = (name: string) => second.joined.find((t) => t.startsWith(`${name} to `))!;
    for (const line of ["SCK", "SDI", "SDO"]) expect(said(line), line).not.toMatch(/GPIO/);
    expect(said("CS")).toMatch(/GPIO\d+/);
    expect(/GPIO(\d+)/.exec(said("CS"))![1]).not.toBe(pins.CS);
    // The Pico carries one clock and two data nets for both pieces, and a chip select for each.
    const nl = netlist(second.design);
    const pico = second.design.parts.find((p) => p.id === one.pico)!;
    const sckPin = [...nl.of.entries()].filter(([k, v]) => k.startsWith(`${pico.id}:`) && v).map(([, v]) => v);
    expect([...new Set(sckPin)].filter((n) => /SPI\d\.(SCK|SDI|SDO|CS)$/.test(n)).sort()).toEqual(["SPI1.CS", "SPI1.SCK", "SPI1.SDI", "SPI1.SDO", "SPI2.CS"]);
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

  describe("on an Arduino Nano, from its own pin table (#943)", () => {
    /** A Nano on the left and a block on the right. */
    const nanoAnd = (id: string) => {
      const nano = placePart(emptyDesign(), "sh1", lookup("arduino-nano-v3-x")!, { x: 0, y: 0 });
      const placed = placeBlock(nano.design, "sh1", buildBlock(spec(id), lookup), [70, 40]);
      const pinOf = (design: typeof placed.design, net: string) => {
        const nl = netlist(design);
        const def = design.defs[nano.part.def]!;
        const pin = def.symbol.pins.find((x) => nl.of.get(`${nano.part.id}:${x.number}`) === net);
        return pin?.name;
      };
      return { d: placed.design, g: placed.design.sheets[0]!.groups![0]!, pinOf, ref: nano.part.ref };
    };

    it("puts I2C on A4 and A5", () => {
      const { d, g, pinOf, ref } = nanoAnd("qwiic");
      const q = joinI2c(d, "sh1", g.id);
      expect(q.joined).toEqual([`SDA to ${ref} A4`, `SCL to ${ref} A5`]);
      expect(pinOf(q.design, "QW1.SDA")).toBe("A4");
      expect(pinOf(q.design, "QW1.SCL")).toBe("A5");
    });

    it("leaves a 3.3 V block's I2C off the Nano's 5 V pins, and says what goes between", () => {
      const { d, g } = nanoAnd("qwiic");
      const q = joinAll(d, "sh1", g.id);
      expect(q.joined.filter((t) => /SDA|SCL/.test(t))).toEqual([]);
      expect(q.left.find((x) => x.name === "SDA")!.why).toBe(
        "The Arduino Nano's I2C pins work at 5 V and this block runs on 3.3 V. Put the I2C level shifter block between them.",
      );
    });

    it("gives a motor driver's inputs to pins that can do them, and never the upload pins", () => {
      const { d, g, ref } = nanoAnd("drv8833");
      const q = joinAll(d, "sh1", g.id);
      const pins = q.joined.filter((t) => t.includes(` to ${ref} `)).map((t) => t.split(" ").pop()!);
      expect(pins.length).toBeGreaterThan(3);
      for (const name of pins) {
        const pin = modulePin(ARDUINO_NANO, name)!;
        expect(pin, name).toBeDefined();
        expect(pin.avoid, name).toBeUndefined();
        expect(pin.jobs, name).toContain("digital");
      }
      // Nothing is on a pin twice.
      expect(new Set(pins).size).toBe(pins.length);
    });

    it("puts an analogue signal on an analogue pin", () => {
      const { d, g, ref } = nanoAnd("battery-monitor");
      const q = joinAll(d, "sh1", g.id);
      const adc = q.joined.find((t) => t.includes(` to ${ref} `));
      expect(adc, JSON.stringify(q)).toMatch(/ A[0-7]$/);
    });

    it("names every pin on the Nano's symbol that takes a signal, and says where each fact was read", () => {
      const def = lookup("arduino-nano-v3-x")!;
      const named = def.symbol.pins.filter((x) => /^[AD]\d/.test(x.name)).map((x) => x.name);
      expect(named.length).toBe(22);
      for (const name of named) expect(modulePin(ARDUINO_NANO, name), name).toBeDefined();
      expect(moduleOf("Arduino Nano 33 IoT")).toBeUndefined();
      for (const src of ARDUINO_NANO.sources) expect(src.url && src.checked).toBeTruthy();
    });
  });

  describe("on an ESP32-C3-DevKitM-1, from its own pin table (#1086)", () => {
    const FREE = ["IO0", "IO1", "IO3", "IO4", "IO5", "IO6", "IO7", "IO10"];
    const espAnd = (id: string) => {
      const esp = placePart(emptyDesign(), "sh1", lookup("esp32-c3-devkitm-1")!, { x: 0, y: 0 });
      const placed = placeBlock(esp.design, "sh1", buildBlock(spec(id), lookup), [90, 40]);
      return { d: placed.design, g: placed.design.sheets[0]!.groups![0]!, ref: esp.part.ref };
    };
    const pinsOf = (joined: string[], ref: string) => joined.filter((t) => t.includes(` to ${ref} `)).map((t) => t.split(" ").pop()!);

    it("puts I2C on two free pins, with no level shifter asked for at 3.3 V", () => {
      const { d, g, ref } = espAnd("qwiic");
      const q = joinAll(d, "sh1", g.id);
      const pins = pinsOf(
        q.joined.filter((t) => /^S(DA|CL) /.test(t)),
        ref,
      );
      expect(pins, JSON.stringify(q)).toHaveLength(2);
      for (const name of pins) expect(FREE, name).toContain(name);
    });

    it("gives a motor driver's inputs to free pins, never a boot, USB or serial pin", () => {
      const { d, g, ref } = espAnd("drv8833");
      const q = joinAll(d, "sh1", g.id);
      const pins = pinsOf(q.joined, ref);
      expect(pins.length, JSON.stringify(q)).toBeGreaterThan(3);
      for (const name of pins) expect(FREE, name).toContain(name);
      expect(new Set(pins).size).toBe(pins.length);
    });

    it("puts an analogue signal on a pin of the first converter", () => {
      const { d, g, ref } = espAnd("battery-monitor");
      const q = joinAll(d, "sh1", g.id);
      expect(pinsOf(q.joined, ref), JSON.stringify(q)).toEqual([expect.stringMatching(/^IO[0134]$/)]);
    });

    it("names every signal pin on the board's symbol, and says where each fact was read", () => {
      const def = lookup("esp32-c3-devkitm-1")!;
      const named = def.symbol.pins.filter((x) => /^(IO\d+|TX|RX)$/.test(x.name)).map((x) => x.name);
      expect(named.length).toBe(15);
      for (const name of named) expect(modulePin(ESP32_C3_DEVKITM_1, name), name).toBeDefined();
      expect(ESP32_C3_DEVKITM_1.pins.filter((x) => !x.avoid).map((x) => x.name)).toEqual(FREE);
      expect(ESP32_C3_DEVKITM_1.sources.length).toBe(3);
      for (const src of ESP32_C3_DEVKITM_1.sources) expect(src.url && src.checked).toBeTruthy();
    });
  });

  describe("on an Arduino Nano ESP32, from its own pin table (#1086)", () => {
    const nanoEspAnd = (id: string) => {
      const esp = placePart(emptyDesign(), "sh1", lookup("arduino-nano-esp32")!, { x: 0, y: 0 });
      const placed = placeBlock(esp.design, "sh1", buildBlock(spec(id), lookup), [90, 40]);
      return { d: placed.design, g: placed.design.sheets[0]!.groups![0]!, ref: esp.part.ref };
    };
    const pinsOf = (joined: string[], ref: string) => joined.filter((t) => t.includes(` to ${ref} `)).map((t) => t.split(" ").pop()!);

    it("puts I2C on A4 and A5, with no level shifter asked for at 3.3 V", () => {
      const { d, g, ref } = nanoEspAnd("qwiic");
      const q = joinAll(d, "sh1", g.id);
      const pins = pinsOf(
        q.joined.filter((t) => /^S(DA|CL) /.test(t)),
        ref,
      );
      expect(pins.map((x) => x.split("/")[0]).sort(), q.joined.join("; ")).toEqual(["SCL", "SDA"]);
      expect(q.left.filter((x) => /shifter/.test(x.why ?? ""))).toEqual([]);
    });

    it("gives a motor driver's inputs to free pins, never a boot pin", () => {
      const { d, g, ref } = nanoEspAnd("drv8833");
      const q = joinAll(d, "sh1", g.id);
      const pins = pinsOf(q.joined, ref);
      expect(pins.length, q.joined.join("; ")).toBeGreaterThan(3);
      for (const name of pins) {
        const pin = modulePin(ARDUINO_NANO_ESP32, name)!;
        expect(pin, name).toBeDefined();
        expect(pin.avoid, name).toBeUndefined();
      }
      expect(new Set(pins).size).toBe(pins.length);
    });

    it("puts an analogue signal on an analogue pin", () => {
      const { d, g, ref } = nanoEspAnd("battery-monitor");
      const q = joinAll(d, "sh1", g.id);
      const adc = pinsOf(q.joined, ref);
      expect(adc, q.joined.join("; ")).toHaveLength(1);
      expect(modulePin(ARDUINO_NANO_ESP32, adc[0]!)!.jobs).toContain("analogue-in");
    });

    it("puts each SPI line on the pin printed for it: data in to COPI, data out to CIPO", () => {
      const { d, g, ref } = nanoEspAnd("spi-header");
      const q = joinAll(d, "sh1", g.id);
      const to = Object.fromEntries(q.joined.filter((t) => t.includes(` to ${ref} `)).map((t) => [t.split(" ")[0]!, t.split(" ").pop()!]));
      expect(to, q.joined.join("; ")).toMatchObject({ SCK: "D13/SCK", SDI: "D11/COPI", SDO: "D12/CIPO" });
      expect(modulePin(ARDUINO_NANO_ESP32, to.CS!)!.avoid).toBeUndefined();
    });

    it("names every signal pin on the board's symbol, keeps the boot pins back, and says where each fact was read", () => {
      const def = lookup("arduino-nano-esp32")!;
      const named = def.symbol.pins.filter((x) => /^([AD]\d|SDA|SCL|B[01])/.test(x.name)).map((x) => x.name);
      expect(named.length).toBe(24);
      for (const name of named) expect(modulePin(ARDUINO_NANO_ESP32, name), name).toBeDefined();
      expect(ARDUINO_NANO_ESP32.pins.filter((x) => x.avoid).map((x) => x.name)).toEqual(["B0", "B1"]);
      expect(moduleOf("Arduino Nano ESP32")).toBe(ARDUINO_NANO_ESP32);
      // Every pin handed out has its GPIO number, for the code written from the board, and no two share one.
      const free = ARDUINO_NANO_ESP32.pins.filter((x) => !x.avoid).map((x) => x.name);
      expect(Object.keys(ARDUINO_NANO_ESP32.gpio!).sort()).toEqual([...free].sort());
      expect(new Set(Object.values(ARDUINO_NANO_ESP32.gpio!)).size).toBe(free.length);
      expect(ARDUINO_NANO_ESP32.sources.length).toBe(4);
      for (const src of ARDUINO_NANO_ESP32.sources) expect(src.url && src.checked).toBeTruthy();
    });
  });

  describe("on an Arduino Nano RP2040 Connect, from its own pin table (#1086)", () => {
    const T = ARDUINO_NANO_RP2040_CONNECT;
    const rpAnd = (id: string) => {
      const mcu = placePart(emptyDesign(), "sh1", lookup("arduino-nano-rp2040-connect")!, { x: 0, y: 0 });
      const placed = placeBlock(mcu.design, "sh1", buildBlock(spec(id), lookup), [90, 40]);
      return { d: placed.design, g: placed.design.sheets[0]!.groups![0]!, ref: mcu.part.ref };
    };
    const pinsOf = (joined: string[], ref: string) => joined.filter((t) => t.includes(` to ${ref} `)).map((t) => t.split(" ").pop()!);

    it("puts I2C on A4 and A5, and nothing else there", () => {
      const { d, g, ref } = rpAnd("qwiic");
      const q = joinAll(d, "sh1", g.id);
      expect(
        pinsOf(
          q.joined.filter((t) => /^S(DA|CL) /.test(t)),
          ref,
        )
          .map((x) => x.split("/")[0])
          .sort(),
        q.joined.join("; "),
      ).toEqual(["SCL", "SDA"]);
      for (const id of ["drv8833", "servo-headers", "ultrasonic-header"]) {
        const o = rpAnd(id);
        const pins = pinsOf(joinAll(o.d, "sh1", o.g.id).joined, o.ref);
        for (const name of pins.filter((n) => !/^(3V3|VUSB|VIN|GND)/.test(n))) expect(modulePin(T, name)!.jobs, `${id} ${name}`).toContain("digital");
      }
    });

    it("puts an analogue signal on A0 to A3, the RP2040's own converter", () => {
      const { d, g, ref } = rpAnd("battery-monitor");
      const q = joinAll(d, "sh1", g.id);
      expect(pinsOf(q.joined, ref), q.joined.join("; ")).toEqual([expect.stringMatching(/^A[0-3]$/)]);
    });

    it("names every signal pin on the board's symbol, with a GPIO number wherever the RP2040 has the pin", () => {
      const def = lookup("arduino-nano-rp2040-connect")!;
      const named = def.symbol.pins.filter((x) => /^([AD]\d|SDA|SCL)/.test(x.name)).map((x) => x.name);
      expect(named.length).toBe(22);
      for (const name of named) expect(modulePin(T, name), name).toBeDefined();
      expect(moduleOf("Arduino Nano RP2040 Connect")).toBe(T);
      // A6 and A7 are on the radio module: kept back, and with no RP2040 GPIO number.
      expect(T.pins.filter((x) => x.avoid).map((x) => x.name)).toEqual(["A6", "A7"]);
      expect(Object.keys(T.gpio!).sort()).toEqual(
        T.pins
          .filter((x) => !x.avoid)
          .map((x) => x.name)
          .sort(),
      );
      expect(new Set(Object.values(T.gpio!)).size).toBe(20);
      expect(T.sources.length).toBe(4);
      for (const src of T.sources) expect(src.url && src.checked).toBeTruthy();
    });
  });

  describe("on an Arduino Nano Every, from its own pin table (#1086)", () => {
    const T = ARDUINO_NANO_EVERY;
    const everyAnd = (id: string) => {
      const mcu = placePart(emptyDesign(), "sh1", lookup("arduino-nano-every")!, { x: 0, y: 0 });
      const placed = placeBlock(mcu.design, "sh1", buildBlock(spec(id), lookup), [90, 40]);
      const q = joinAll(placed.design, "sh1", placed.design.sheets[0]!.groups![0]!.id);
      const on = (re: RegExp) => q.joined.filter((t) => re.test(t) && t.includes(` to ${mcu.part.ref} `)).map((t) => t.split(" ").pop()!);
      return { q, on };
    };

    it("puts PWM on the pins that have it and SPI on the pins printed for it, and asks for a level shifter on I2C", () => {
      const motors = everyAnd("drv8833");
      const pwm = motors.on(/^[AB]IN\d /);
      expect(pwm.length, motors.q.joined.join("; ")).toBe(4);
      for (const n of pwm) expect(["D3", "D5", "D6", "D9", "D10"]).toContain(n);
      const i2c = everyAnd("qwiic");
      // A 3.3 V piece is not joined straight to this 5 V board's I2C pins.
      expect(i2c.q.left.map((x) => x.name)).toEqual(["SDA", "SCL"]);
      expect(i2c.q.left[0]!.why).toContain("The Arduino Nano Every's I2C pins work at 5 V");
      const spi = everyAnd("spi-header");
      expect(spi.on(/^SCK /), spi.q.joined.join("; ")).toEqual(["SCK"]);
      expect(spi.on(/^(SDI|MOSI|COPI) /)).toEqual(["MOSI"]);
      expect(spi.on(/^(SDO|MISO|CIPO) /)).toEqual(["MISO"]);
    });

    it("names every signal pin on the board's symbol", () => {
      const def = lookup("arduino-nano-every")!;
      const named = def.symbol.pins.filter((x) => /^([AD]\d|SDA|SCL|TX1|RX1|MOSI|MISO|SCK)/.test(x.name)).map((x) => x.name);
      expect(named.length).toBe(22);
      for (const name of named) expect(modulePin(T, name), name).toBeDefined();
      expect(moduleOf("Arduino Nano Every")).toBe(T);
      expect(modulePin(T, "D11")).toBeUndefined();
    });
  });
});
