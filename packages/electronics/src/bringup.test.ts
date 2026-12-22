import { writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { addTestPoints, boardTest } from "./bringup";
import { addLabel, placePart } from "./edit";
import { inflate, type LibraryPack } from "./library/pack";
import starter from "../library/starter.json";
import { emptyDesign, withFixedIds, type ElectronicsDesign, type Id, type P2 } from "./model";
import { boardPads } from "./board";
import { dist } from "./geom";
import { placedPins } from "./nets";
import { robotBlocksBoard } from "./sampleBlocks";
import { pushToBoard } from "./sync";

const pack = starter as unknown as LibraryPack;
const lookup = (id: string) =>
  inflate(
    pack,
    pack.parts.find((x) => x.id === id)!,
  );

/**
 * A controller with one of each thing the script knows, each on its own pin: an LED through its resistor, a button to
 * ground, a buzzer, a knob on an ADC pin, three colour LEDs in a chain, a distance sensor, a DHT11, and a header pin
 * nothing tells the job of.
 */
function bench(controller = "pico"): ElectronicsDesign {
  return withFixedIds(() => {
    let d = emptyDesign();
    const sheet = d.sheets[0]!.id;
    const place = (id: string, x: number, y: number) => {
      const p = placePart(d, sheet, lookup(id), { x, y });
      d = p.design;
      return p.part.id;
    };
    const pin = (part: Id, name: string): P2 => placedPins(d).find((p) => p.part === part && (p.name === name || p.pin === name))!.at;
    const label = (at: P2, name: string) => (d = addLabel(d, sheet, name, at[0], at[1]));
    // Labels with one name are one net: as good as a wire, and they never cross anything.
    let nets = 0;
    const join = (a: P2, b: P2) => {
      nets += 1;
      label(a, `N${nets}`);
      label(b, `N${nets}`);
    };
    const mcu = place(controller, 0, 0);
    const gp = (n: number) => placedPins(d).find((p) => p.part === mcu && new RegExp(`^(GPIO|IO)${n}(_|$)`).test(p.name))!.at;
    const pico = controller === "pico";
    const [led, button, buzzer, pixels, knob, trig, echo, sensor, spare] = pico ? [15, 14, 13, 12, 26, 10, 11, 9, 8] : [15, 14, 13, 12, 32, 25, 26, 27, 33];
    const r = place("resistor", 100, 60);
    const d1 = place("led", 140, 60);
    join(gp(led), pin(r, "1"));
    join(pin(r, "2"), pin(d1, "A"));
    label(pin(d1, "K"), "GND");
    const sw = place("button", 100, 30);
    join(gp(button), pin(sw, "1"));
    label(pin(sw, "2"), "GND");
    const bz = place("buzzer", 100, 0);
    join(gp(buzzer), pin(bz, "+"));
    label(pin(bz, "-"), "GND");
    const rv = place("potentiometer", 100, -30);
    join(gp(knob), pin(rv, "2"));
    label(pin(rv, "1"), "GND");
    label(pin(rv, "3"), "3V3");
    let din = gp(pixels);
    for (let i = 0; i < 3; i += 1) {
      const px = place("ws2812b", 200 + i * 30, 0);
      join(din, pin(px, "DIN"));
      din = pin(px, "DOUT");
    }
    const us = place("hc-sr04", 200, -60);
    join(gp(trig), pin(us, "Trig"));
    join(gp(echo), pin(us, "Echo"));
    const th = place("dht11", 200, -100);
    join(gp(sensor), pin(th, "DATA"));
    const j = place("header-1x03", -100, 0);
    join(gp(spare), pin(j, "1"));
    return d;
  });
}

describe("the board test script", () => {
  it("tries each thing on the pin the board joins it to, lights first and moving parts last", () => {
    const t = boardTest(bench(), { name: "Bench", date: "2026-12-22" });
    expect(t.controller).toEqual({ ref: "A1", name: "Raspberry Pi Pico" });
    expect(t.fileName).toBe("bench_test.py");
    expect(t.tests.map((x) => [x.title, x.pins.join(" ")])).toEqual([
      ["A1 is running", ""],
      ["3 colour LEDs from D2", "GP12"],
      ["LED D1", "GP15"],
      ["Switch SW1", "GP14"],
      ["Sound BZ1", "GP13"],
      ["Distance sensor U1", "GP10 GP11"],
      ["Temperature sensor U2", "GP9"],
      ["Knob RV1", "GP26"],
    ]);
    expect(t.untested).toEqual([{ pin: "GP8", goesTo: "J1 pin 1" }]);
    const s = t.script;
    // The LED's resistor is looked through; driven into its anode, high lights it.
    expect(s).toContain("led = Pin(15, Pin.OUT)");
    expect(s).toMatch(/for _ in range\(3\):\n {8}led.value\(1\)/);
    // A button to ground reads with the pull-up, and low is pressed.
    expect(s).toContain("sw = Pin(14, Pin.IN, Pin.PULL_UP)");
    expect(s).toContain("if start == 0:");
    expect(s).toContain("np = neopixel.NeoPixel(Pin(12), 3)");
    expect(s).toContain("adc = ADC(Pin(26))");
    expect(s).toContain("s = dht.DHT11(Pin(9))");
    expect(s).toContain("#   GP8 goes to J1 pin 1");
    // Every test is in the list the script runs, in order.
    expect(s.match(/^def test_\d+\(\):$/gm)).toHaveLength(8);
    expect(s).toContain('("Knob RV1", test_8),');
  });

  it("writes Python a MicroPython board can read: four-space blocks and no tabs", () => {
    const s = boardTest(bench()).script;
    if (process.env.BRINGUP_OUT) writeFileSync(process.env.BRINGUP_OUT, s);
    expect(s).not.toContain("\t");
    for (const line of s.split("\n")) expect(line.length - line.trimStart().length).toSatisfy((n: number) => n % 4 === 0);
    // A function body never ends where a block opened.
    expect(s).not.toMatch(/:\n\n/);
  });

  it("names ESP32 pins by their GPIO numbers and reads a knob only on an ADC pin", () => {
    const t = boardTest(bench("esp32-wroom-32e"));
    expect(t.controller?.name).toBe("ESP32-WROOM-32E");
    expect(t.tests.map((x) => x.title)).not.toContain("A1 is running");
    expect(t.tests.find((x) => x.title === "Knob RV1")?.pins).toEqual(["GPIO32"]);
    expect(t.script).not.toContain('Pin("LED"');
  });

  it("drives the robot sample's motors through the DRV8833, its servos and its Qwiic socket", () => {
    const t = boardTest(robotBlocksBoard(), { name: "Robot board from blocks" });
    expect(t.tests.map((x) => [x.title, x.pins.join(" ")])).toEqual([
      ["A1 is running", ""],
      ["I2C on GP0 and GP1", "GP0 GP1"],
      ["Servo M1", "GP6"],
      ["Servo M2", "GP7"],
      ["Motor M5", "GP2 GP3"],
      ["Motor M6", "GP4 GP5"],
    ]);
    expect(t.untested).toEqual([]);
    expect(t.script).toContain("bus = I2C(0, scl=Pin(1), sda=Pin(0), freq=100000)");
    expect(t.script).toContain('for fast, slow, name in ((2, 3, "one way"), (3, 2, "the other way")):');
    // VSYS is the 5 V boost's output: the Pico reads it on ADC 29.
    expect(t.script).toContain('report("VSYS is 5 V", 4.75 <= vsys <= 5.25, "%.2f V" % vsys)');
  });

  it("lists the voltages to check first, from the blocks that make them", () => {
    const t = boardTest(robotBlocksBoard());
    expect(t.ground).toMatch(/GND/);
    expect(t.ground).not.toMatch(/SHIELD/);
    expect(t.voltages.map((v) => [v.label, v.expect, v.from])).toEqual([
      ["5V", "5 V", "5 V boost from a LiPo"],
      ["5V", "5 V", "USB-C power in"],
      ["BAT+", "3 to 4.2 V", "LiPo charger"],
      ["3V3", "3.3 V", "3.3 V regulator"],
    ]);
    expect(t.voltages[3]).toMatchObject({ min: 3.14, max: 3.47 });
    expect(t.script).toMatch(/# Before you run it, check the voltages/);
    expect(t.script).toContain("BAT+ from the LiPo charger");
    expect(t.script).toContain("3V3 from the 3.3 V regulator");
  });

  it("names supplies from their power symbols when no block says", () => {
    const t = boardTest(bench());
    expect(t.voltages.map((v) => [v.label, v.expect])).toEqual([["3V3", "3.3 V"]]);
  });

  it("adds a test point for each voltage and ground, clear of every pad, and the script then names them", () => {
    const d = robotBlocksBoard();
    const { design, added } = addTestPoints(d);
    expect(added).toEqual(["TP1", "TP2", "TP3", "TP4", "TP5"]);
    const marks = design.board!.marks!;
    expect(marks.map((m) => m.net)).toEqual(["BOOST1.5V", "CHG1.VIN", "BOOST1.VIN", "MD1.SLEEP", "GND"]);
    for (const m of marks) for (const p of boardPads(d)) expect(dist([m.x, m.y], p.centre ?? p.at)).toBeGreaterThan(0.5 + Math.hypot(p.pad.w, p.pad.h) / 2);
    const t = boardTest(design);
    expect(t.voltages.every((v) => v.testPoint)).toBe(true);
    expect(t.ground).toBe("TP5");
    // Asked again, there is nothing more to add.
    expect(addTestPoints(design).added).toEqual([]);
  });

  it("says why when the board has no controller it can write MicroPython for", () => {
    const uno = withFixedIds(() => placePart(emptyDesign(), "sh1", lookup("arduino-nano-v3-x"), { x: 0, y: 0 }).design);
    const t = boardTest(uno);
    expect(t.controller).toBeNull();
    expect(t.script).toBe("");
    expect(t.why).toMatch(/A1 \(Arduino Nano\) isn't one of those yet/);
    expect(boardTest(emptyDesign()).why).toMatch(/^Add a Raspberry Pi Pico/);
    expect(addTestPoints(pushToBoard(emptyDesign()).design).added).toEqual([]);
  });
});
