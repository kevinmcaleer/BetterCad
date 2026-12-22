import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { emptyDesign, netlist, type LibraryPack } from "@bettercad/electronics";
import { check } from "@bettercad/electronics/erc";
import { BRAINS, buildCircuit, cautions, planOf, type Answers, type Extra } from "./recipe";

const pack = JSON.parse(readFileSync(join(__dirname, "../../../packages/electronics/library/starter.json"), "utf8")) as LibraryPack;
const found = (a: Answers) => {
  const built = buildCircuit(emptyDesign(), a, pack);
  return { built, found: check(built.design).filter((r) => r.waived === undefined) };
};

describe("the guided path's circuit", () => {
  it("lists the brain first, then a circuit for each answer", () => {
    const plan = planOf({ brain: "pico-w", motors: true, servos: true, power: "lipo", extras: ["qwiic"] });
    expect(plan.map((p) => p.id)).toEqual([
      "pico-w",
      "usb-c-power",
      "lipo-charger",
      "lipo-protect",
      "boost-5v",
      "drv8833",
      "motor-terminals",
      "servo-headers",
      "qwiic",
    ]);
    expect(planOf({ brain: "pico", motors: false, servos: true, power: "usb", extras: [] }).map((p) => p.id)).toEqual(["pico", "servo-headers"]);
  });

  it("builds every mix of answers with nothing left over and no error in the rules check", () => {
    const sets: Extra[][] = [[], ["qwiic"], ["ultrasonic"], ["button"], ["line"], ["buzzer"], ["qwiic", "ultrasonic", "button", "line", "buzzer"]];
    for (const power of ["usb", "lipo", "aa"] as const)
      for (const motors of [true, false])
        for (const servos of [true, false])
          for (const extras of sets) {
            if (!motors && !servos && !extras.length && power === "usb") continue;
            const a: Answers = { brain: "pico", motors, servos, power, extras };
            const { built, found: lines } = found(a);
            const what = JSON.stringify(a);
            expect(built.left, what).toEqual([]);
            expect(
              lines.filter((r) => r.level === "error").map((r) => r.text),
              what,
            ).toEqual([]);
            // The one warning is a true one: four servos can ask for more than a 1 A boost or a 3 A battery path gives.
            const warnings = lines.filter((r) => r.level === "warning").map((r) => r.text);
            expect(
              warnings.every((t) => /gives about [13] A/.test(t)),
              `${what} ${warnings.join(" | ")}`,
            ).toBe(true);
            expect(warnings.length, what).toBe(power !== "usb" && servos ? 1 : 0);
          }
  }, 120_000);

  it("says what a mix of answers costs before it is built", () => {
    const base: Answers = { brain: "pico", motors: true, servos: false, power: "usb", extras: [] };
    expect(cautions(base)).toEqual([]);
    expect(cautions({ ...base, servos: true })).toEqual(["USB power runs one or two small servos. Pick the LiPo battery for more."]);
    expect(cautions({ ...base, power: "aa", servos: true, extras: ["ultrasonic"] })).toEqual([
      "Three AA batteries give about 4.5 V. Servos and the distance sensor want 5 V, so pick the LiPo battery for them.",
    ]);
    expect(cautions({ ...base, power: "aa", extras: ["line", "buzzer"] })).toEqual([]);
  });

  it("runs a pack of AA cells through reverse protection to the module and the motors", () => {
    const { built } = found({ brain: "pico", motors: true, servos: false, power: "aa", extras: ["line", "buzzer"] });
    const nl = netlist(built.design);
    const mcu = built.design.parts[0]!;
    const vsys = nl.nets.find((n) => n.pins.some((p) => p.part === mcu.id && p.pin === "39"));
    expect(vsys?.names).toEqual(expect.arrayContaining(["RP1.OUT", "MD1.VM"]));
    expect(nl.nets.find((n) => n.names.includes("PK1.BAT"))?.names).toContain("RP1.IN");
    // The sensors and the buzzer run from the module's 3.3 V.
    const three = nl.nets.find((n) => n.pins.some((p) => p.part === mcu.id && p.pin === "36"));
    expect(three?.names).toEqual(expect.arrayContaining(["LS1.3V3", "BZ1.3V3"]));
  });

  it("builds on each kind of Pico", () => {
    for (const [brain] of BRAINS) {
      const { built, found: lines } = found({ brain, motors: true, servos: false, power: "usb", extras: ["qwiic"] });
      expect(built.left, brain).toEqual([]);
      expect(
        lines.filter((r) => r.level === "error"),
        brain,
      ).toEqual([]);
    }
  });

  it("joins the supply chain end to end on a battery", () => {
    const { built } = found({ brain: "pico", motors: true, servos: false, power: "lipo", extras: [] });
    const d = built.design;
    const nl = netlist(d);
    const ref = (id: string) => d.parts.find((p) => p.id === id)?.ref;
    const mcu = d.parts[0]!;
    const vsys = nl.nets.find((n) => n.pins.some((p) => p.part === mcu.id && p.pin === "39"));
    // The boost's 5 V runs the module; the cell, not the 5 V, runs the motors.
    expect(vsys?.names).toContain("BOOST1.5V");
    const cell = nl.nets.find((n) => n.names.includes("MD1.VM"));
    expect(cell?.names).toContain("BOOST1.VIN");
    expect(cell?.pins.some((p) => /^J/.test(ref(p.part) ?? ""))).toBe(true);
    expect(cell).not.toBe(vsys);
  });
});
