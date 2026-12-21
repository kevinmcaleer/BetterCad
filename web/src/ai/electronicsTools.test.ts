import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { LibraryPack } from "@bettercad/electronics";
import { check } from "@bettercad/electronics/erc";
import { newDoc, type ModelDoc } from "@bettercad/kernel/document";
import { ELECTRONICS_TOOLS, describeCircuit, runElectronicsTool } from "./electronicsTools";

const pack = JSON.parse(readFileSync(join(__dirname, "../../../packages/electronics/library/starter.json"), "utf8")) as LibraryPack;

const run = (doc: ModelDoc, name: string, input: unknown = {}) => {
  const out = runElectronicsTool(doc, name, input, pack);
  expect(out.error, out.result).toBeFalsy();
  return out;
};

describe("Ask AI's electronics tools (#946)", () => {
  it("describes every tool with an object schema", () => {
    for (const t of ELECTRONICS_TOOLS) {
      expect(t.input_schema.type).toBe("object");
      expect(t.description.length).toBeGreaterThan(10);
    }
    expect(ELECTRONICS_TOOLS.map((t) => t.name)).toEqual([
      "plan",
      "list_blocks",
      "get_circuit",
      "place_module",
      "place_block",
      "join_block",
      "join",
      "check_circuit",
    ]);
  });

  it("lists the blocks with their points, and an empty schematic", () => {
    const out = run(newDoc(), "list_blocks");
    expect(out.result).toMatch(/^reg-3v3-linear: /m);
    expect(out.result).toMatch(/drv8833: .*VM \(power-in, 2\.7 to 10\.8 V, needed: Motor supply\)/);
    expect(describeCircuit(newDoc())).toBe("The schematic is empty.");
  });

  it("builds a two-motor robot from a Pico and blocks, with no errors in the rules check", () => {
    let doc = newDoc();
    const step = (name: string, input: unknown = {}) => {
      const out = run(doc, name, input);
      doc = out.doc;
      return out;
    };
    expect(step("place_module", { module: "pico" }).result).toMatch(/^Placed A1 \(Raspberry Pi Pico\)/);
    expect(step("place_block", { block: "usb-c-power" }).result).toMatch(/^Placed .* as USB1\. Points: USB1\.5V/);
    step("place_block", { block: "reg-3v3-linear" });
    expect(step("place_block", { block: "drv8833" }).result).toContain("MD1.VM (power-in, 2.7 to 10.8 V, needed: Motor supply)");
    // Join it for me does what has one clear place to go, and says what it left.
    const reg = step("join_block", { block: "REG1" });
    expect(reg.result).toMatch(/Left for you: .*VIN/);
    step("join", { from: "REG1.VIN", to: "USB1.5V" });
    const motors = step("join_block", { block: "MD1" });
    expect(motors.result).toMatch(/AIN1 to A1 GPIO\d+/);
    step("join", { from: "MD1.VM", to: "usb1.5v" });
    step("join", { from: "USB1.5V", to: "A1.VBUS" });
    const circuit = step("get_circuit").result;
    expect(circuit).toMatch(/^Part A1 \(Raspberry Pi Pico\)\. Free pins: /m);
    expect(circuit).toMatch(/Block MD1 \(Two DC motors \(DRV8833\)\): .*VM joined to MD1\.VM; GND joined to GND\./);
    expect(circuit).toMatch(/Block USB1 .*5V joined to MD1\.VM/);
    const found = check(doc.electronics!).filter((r) => r.level === "error");
    // What is left is the motor wires, which are the person's to choose, and the Pico's unused pins.
    expect(found.filter((r) => !/^(pin-open|block-point-open)$/.test(r.rule)).map((r) => r.text)).toEqual([]);
    expect(step("check_circuit").note).toMatch(/^Ran the rules check: \d+ errors? and \d+ warnings?\.$/);
    // Every call changed only the circuit: no timeline step was made.
    expect(doc.features).toEqual([]);
  });

  it("answers a bad call with words the AI can act on, and changes nothing", () => {
    const doc = run(newDoc(), "place_block", { block: "qwiic" }).doc;
    for (const [name, input, said] of [
      ["place_block", { block: "nope" }, /There is no block nope\. Call list_blocks/],
      ["join", { from: "QW1.NOPE", to: "QW1.SDA" }, /QW1 has no point NOPE\. Its points are /],
      ["join", { from: "ZZ9.SDA", to: "QW1.SDA" }, /There is no block with the tag ZZ9/],
      ["join", { from: "QW1.SDA", to: "A1.GPIO0" }, /There is no block or part called A1/],
      ["join_block", { block: "MD7" }, /There is no block with the tag MD7/],
      ["place_module", { module: "esp32" }, /There is no module esp32/],
    ] as const) {
      const out = runElectronicsTool(doc, name, input, pack);
      expect(out.error).toBe(true);
      expect(out.result).toMatch(said);
      expect(out.doc).toBe(doc);
    }
    expect(runElectronicsTool(newDoc(), "place_block", { block: "qwiic" }, null).result).toMatch(/parts library did not load/);
  });
});
