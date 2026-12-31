import { writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildBlock, placeBlock } from "./blocks";
import { lookup } from "./blocks.test";
import { codeOut } from "./codeOut";
import { joinAll } from "./connect";
import { placePart } from "./edit";
import { STARTER_BLOCKS } from "./library/blocks";
import { emptyDesign, type ElectronicsDesign } from "./model";

const spec = (id: string) => STARTER_BLOCKS.find((b) => b.id === id)!;
/** A Pico and these pieces, each joined by Join it for me. */
function robot(ids: string[]): ElectronicsDesign {
  let d = placePart(emptyDesign(), "sh1", lookup("pico")!, { x: 0, y: 0 }).design;
  ids.forEach((id, i) => {
    d = placeBlock(d, "sh1", buildBlock(spec(id), lookup), [80 + (i % 3) * 90, 40 + Math.floor(i / 3) * 120]).design;
    d = joinAll(d, "sh1", d.sheets[0]!.groups!.at(-1)!.id).design;
  });
  return d;
}

describe("code out (#1089)", () => {
  it("says why there is no code before any piece is on a pin", () => {
    expect(codeOut(emptyDesign()).why).toMatch(/^There are no pieces yet/);
    const d = placeBlock(emptyDesign(), "sh1", buildBlock(spec("drv8833"), lookup), [0, 0]).design;
    const out = codeOut(d);
    expect(out.why).toMatch(/^No piece is joined to a microcontroller pin yet/);
    expect(out.left.every((l) => /^Two DC motors \(DRV8833\) \(MD1\) /.test(l))).toBe(true);
    expect(out.left.length).toBeGreaterThan(0);
    expect(out.pins).toBe("");
  });

  it("writes every piece's pins by name, and they are the pins the pieces are joined to", () => {
    const d = robot(["drv8833", "ultrasonic-header", "button"]);
    const out = codeOut(d, { name: "Rover" });
    expect(out.pins).toMatch(/^# Pins for Rover, written by BetterCad/);
    const pin = Object.fromEntries([...out.pins.matchAll(/^(\w+) = (\d+)$/gm)].map((m) => [m[1]!, Number(m[2])]));
    for (const name of ["MD1_AIN1", "MD1_AIN2", "MD1_BIN1", "MD1_BIN2", "US1_TRIG", "US1_ECHO", "BTN1_BTN"]) expect(pin[name], name).toBeGreaterThanOrEqual(0);
    // No two points share a pin.
    expect(new Set(Object.values(pin)).size).toBe(Object.values(pin).length);
    expect(out.count).toBe(Object.keys(pin).length);
    expect(out.pins).toContain("# Two DC motors (DRV8833) (MD1)");
  });

  it("writes an ESP32-C3 board's pins as its GPIO numbers (#1086)", () => {
    let d = placePart(emptyDesign(), "sh1", lookup("esp32-c3-devkitm-1")!, { x: 0, y: 0 }).design;
    d = placeBlock(d, "sh1", buildBlock(spec("drv8833"), lookup), [90, 40]).design;
    d = joinAll(d, "sh1", d.sheets[0]!.groups!.at(-1)!.id).design;
    const pin = Object.fromEntries([...codeOut(d).pins.matchAll(/^(\w+) = (\d+)$/gm)].map((m) => [m[1]!, Number(m[2])]));
    expect(Object.keys(pin)).toEqual(expect.arrayContaining(["MD1_AIN1", "MD1_AIN2", "MD1_BIN1", "MD1_BIN2"]));
    expect(new Set(Object.values(pin)).size).toBe(Object.values(pin).length);
    for (const n of Object.values(pin)) expect([0, 1, 3, 4, 5, 6, 7, 10]).toContain(n);
  });

  it("writes an Arduino Nano ESP32's pins as the GPIO numbers behind its printed names (#1086)", () => {
    let d = placePart(emptyDesign(), "sh1", lookup("arduino-nano-esp32")!, { x: 0, y: 0 }).design;
    d = placeBlock(d, "sh1", buildBlock(spec("drv8833"), lookup), [90, 40]).design;
    d = joinAll(d, "sh1", d.sheets[0]!.groups!.at(-1)!.id).design;
    d = placeBlock(d, "sh1", buildBlock(spec("qwiic"), lookup), [90, 90]).design;
    d = joinAll(d, "sh1", d.sheets[0]!.groups!.at(-1)!.id).design;
    const pin = Object.fromEntries([...codeOut(d).pins.matchAll(/^(\w+) = (\d+)$/gm)].map((m) => [m[1]!, Number(m[2])]));
    // D2 to D5 are GPIO5 to GPIO8; A4 and A5, the I2C pins, are GPIO11 and GPIO12.
    expect(pin).toMatchObject({ MD1_AIN1: 5, MD1_AIN2: 6, MD1_BIN1: 7, MD1_BIN2: 8 });
    expect(
      Object.entries(pin)
        .filter(([k]) => /_S(DA|CL)$/.test(k))
        .map(([, n]) => n)
        .sort(),
    ).toEqual([11, 12]);
    expect(codeOut(d).left).toEqual([]);
  });

  it("writes an Arduino Nano RP2040 Connect's pins as the RP2040's GPIO numbers (#1086)", () => {
    let d = placePart(emptyDesign(), "sh1", lookup("arduino-nano-rp2040-connect")!, { x: 0, y: 0 }).design;
    d = placeBlock(d, "sh1", buildBlock(spec("drv8833"), lookup), [90, 40]).design;
    d = joinAll(d, "sh1", d.sheets[0]!.groups!.at(-1)!.id).design;
    d = placeBlock(d, "sh1", buildBlock(spec("qwiic"), lookup), [90, 90]).design;
    d = joinAll(d, "sh1", d.sheets[0]!.groups!.at(-1)!.id).design;
    const pin = Object.fromEntries([...codeOut(d).pins.matchAll(/^(\w+) = (\d+)$/gm)].map((m) => [m[1]!, Number(m[2])]));
    // D2 is GPIO25 and D3 to D6 are GPIO15 to GPIO18; A4 and A5, the I2C pins, are GPIO12 and GPIO13.
    expect(pin).toMatchObject({ MD1_SLEEP: 25, MD1_AIN1: 15, MD1_AIN2: 16, MD1_BIN1: 17, MD1_BIN2: 18 });
    expect(
      Object.entries(pin)
        .filter(([k]) => /_S(DA|CL)$/.test(k))
        .map(([, n]) => n)
        .sort(),
    ).toEqual([12, 13]);
    expect(codeOut(d).left).toEqual([]);
  });

  it("writes a starter for each piece it knows, using only names the pins file has", () => {
    const d = robot(["drv8833", "ultrasonic-header", "button", "imu-module", "wheel-encoders", "buzzer"]);
    const out = codeOut(d);
    expect(out.main).toContain("from machine import PWM, Pin, SoftI2C, time_pulse_us");
    expect(out.main).toContain("import struct");
    expect(out.main).toContain("def md1_drv8833(speed=0.5, seconds=1):");
    expect(out.main).toContain("def us1_ultrasonic_header():");
    expect(out.main).toContain('print("Two DC motors (DRV8833) (MD1):", md1_drv8833(speed=0.5, seconds=1))');
    const names = new Set([...out.pins.matchAll(/^(\w+) = \d+$/gm)].map((m) => m[1]!));
    const usedNames = [...out.main.matchAll(/pins\.([A-Z]\w+)/g)].map((m) => m[1]!);
    expect(usedNames.length).toBeGreaterThan(10);
    for (const n of usedNames) expect(names.has(n), n).toBe(true);
    // Python blocks are indented by four spaces and nothing is left half written.
    expect(out.main).not.toMatch(/undefined|null|\t/);
    if (process.env.CODE_OUT_DUMP) writeFileSync(process.env.CODE_OUT_DUMP, out.main);
  });

  it("leaves out a starter whose pins are not all joined, and still lists the pins that are", () => {
    let d = placePart(emptyDesign(), "sh1", lookup("pico")!, { x: 0, y: 0 }).design;
    d = placeBlock(d, "sh1", buildBlock(spec("status-led"), lookup), [80, 40]).design;
    d = joinAll(d, "sh1", d.sheets[0]!.groups![0]!.id).design;
    d = placeBlock(d, "sh1", buildBlock(spec("ultrasonic-header"), lookup), [200, 40]).design;
    const out = codeOut(d);
    expect(out.main).toContain("def led1_status_led():");
    expect(out.main).not.toContain("ultrasonic");
    expect(out.left).toEqual(expect.arrayContaining([expect.stringMatching(/\(US1\) TRIG$/)]));
  });
});
