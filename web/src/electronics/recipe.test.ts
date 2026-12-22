import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { emptyDesign, netlist, type LibraryPack } from "@bettercad/electronics";
import { check } from "@bettercad/electronics/erc";
import { BRAINS, buildCircuit, planOf, type Answers, type Extra } from "./recipe";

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
    const sets: Extra[][] = [[], ["qwiic"], ["ultrasonic"], ["button"], ["qwiic", "ultrasonic", "button"]];
    for (const power of ["usb", "lipo"] as const)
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
            // The one warning is a true one: a 1 A boost with four servos on it.
            const warnings = lines.filter((r) => r.level === "warning").map((r) => r.text);
            expect(
              warnings.every((t) => /gives about 1 A/.test(t)),
              `${what} ${warnings.join(" | ")}`,
            ).toBe(true);
            expect(warnings.length, what).toBe(power === "lipo" && servos ? 1 : 0);
          }
  }, 120_000);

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
