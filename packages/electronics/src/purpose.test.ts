import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { emptyDesign, inflate, placePart, addLabel, placedPins, type LibraryPack } from "./index";
import { intentChecks, needState, partLines, tickOff } from "./purpose";

const pack = JSON.parse(readFileSync(join(__dirname, "../library/starter.json"), "utf8")) as LibraryPack;
const def = (id: string) =>
  inflate(
    pack,
    pack.parts.find((p) => p.id === id)!,
  );

/** A BME280 on its own, its supply pins on 3V3 and ground: no capacitor anywhere. */
function lonelyChip() {
  let d = emptyDesign();
  const sheet = d.sheets[0]!.id;
  const put = placePart(d, sheet, def("bme280"), { x: 0, y: 0 });
  d = put.design;
  for (const pin of placedPins(d).filter((p) => p.part === put.part.id && p.type === "power_in"))
    d = addLabel(d, sheet, /gnd/i.test(pin.name) ? "GND" : "3V3", pin.at[0], pin.at[1]);
  return { d, sheet, chip: put.part };
}

describe("what each part is for (Kev, 2026-12-22)", () => {
  it("finds a loose chip with no capacitor on its supply, until one is there", () => {
    const { d, sheet, chip } = lonelyChip();
    expect(intentChecks(d).find((f) => f.id === "decoupling")).toMatchObject({ parts: [chip.id] });
    const cap = placePart(d, sheet, def("capacitor"), { x: 40, y: 0 });
    let next = cap.design;
    const [a, b] = placedPins(next).filter((p) => p.part === cap.part.id);
    next = addLabel(addLabel(next, sheet, "3V3", a!.at[0], a!.at[1]), sheet, "GND", b!.at[0], b!.at[1]);
    expect(intentChecks(next).some((f) => f.id === "decoupling")).toBe(false);
  });

  it("says a need is broken once its part is gone, and missing when nothing delivers it", () => {
    const { d, chip } = lonelyChip();
    const briefed = tickOff(d, "Measure the air", [
      { need: "Temperature and pressure", parts: [chip.ref] },
      { need: "A display", parts: [] },
    ]);
    expect(briefed.brief!.needs.map((n) => needState(briefed, n))).toEqual(["met", "missing"]);
    const gone = { ...briefed, parts: briefed.parts.filter((p) => p.id !== chip.id) };
    expect(needState(gone, briefed.brief!.needs[0]!)).toBe("broken");
    expect(partLines(d)[0]).toMatchObject({ ref: chip.ref, nets: ["3V3", "GND"] });
  });
});
