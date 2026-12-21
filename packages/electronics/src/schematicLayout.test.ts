import { describe, expect, it } from "vitest";
import { check } from "./erc";
import { groupBoxes } from "./groups";
import { netlist, pinKey } from "./nets";
import { robotBlocksBoard } from "./sampleBlocks";
import { sampleBoard } from "./sample";
import { layOutSchematic } from "./schematicLayout";
import type { ElectronicsDesign } from "./model";

/** Every pair of pins that shared a net still does, and no two that were apart now share one. */
function sameNets(a: ElectronicsDesign, b: ElectronicsDesign) {
  const [x, y] = [netlist(a), netlist(b)];
  for (const n of x.nets) {
    const now = new Set(n.pins.map((p) => y.of.get(pinKey(p.part, p.pin))));
    if (n.pins.length > 1) expect(now.size, n.name).toBe(1);
  }
  for (const n of y.nets) expect(new Set(n.pins.map((p) => x.of.get(pinKey(p.part, p.pin)))).size, n.name).toBeLessThanOrEqual(1);
}

const tagOf = (d: ElectronicsDesign, def: string) => d.sheets[0]!.groups!.find((g) => g.block?.def === def)!.id;

describe("Lay out a schematic as a person would (#1000)", () => {
  const d = robotBlocksBoard();
  const sheet = d.sheets[0]!.id;
  const r = layOutSchematic(d, sheet);
  const boxes = new Map(groupBoxes(r.design, r.design.sheets[0]!).map((b) => [b.id, b.box]));
  const box = (def: string) => boxes.get(tagOf(r.design, def))!;

  it("keeps every connection", () => {
    expect(r.done).toBe(true);
    sameNets(d, r.design);
    const errs = (x: ElectronicsDesign) => check(x).filter((c) => c.level === "error" && c.waived === undefined).length;
    expect(errs(r.design)).toBeLessThanOrEqual(errs(d));
  });

  it("puts the supplies in a row above the rest, in the order the power flows", () => {
    const usb = box("usb-c-power");
    const charger = box("lipo-charger");
    const boost = box("boost-5v");
    for (const b of [usb, charger, boost]) expect(b.y1).toBeGreaterThan(box("drv8833").y2);
    expect(usb.x1).toBeLessThan(charger.x1);
  });

  it("puts what the microcontroller drives on its right, joined by a bus", () => {
    const pico = r.design.sheets[0]!.symbols.find((s) => /pico/i.test(r.design.defs[r.design.parts.find((p) => p.id === s.part)?.def ?? ""]?.name ?? ""));
    expect(pico).toBeTruthy();
    expect(box("drv8833").x1).toBeGreaterThan(pico!.x);
    expect(box("servo-headers").x1).toBeGreaterThan(pico!.x);
    const buses = r.design.sheets[0]!.buses ?? [];
    expect(buses.length).toBeGreaterThan(0);
    expect(buses.some((b) => /AIN1/.test(b.name))).toBe(true);
    expect(r.design.sheets[0]!.busEntries!.length).toBeGreaterThan(4);
  });

  it("sets no block over another", () => {
    const all = [...boxes.values()];
    for (let i = 0; i < all.length; i += 1)
      for (let j = i + 1; j < all.length; j += 1) {
        const [a, b] = [all[i]!, all[j]!];
        expect(a.x1 < b.x2 && b.x1 < a.x2 && a.y1 < b.y2 && b.y1 < a.y2).toBe(false);
      }
  });

  it("draws no wire across the sheet", () => {
    const longest = Math.max(...r.design.sheets[0]!.wires.map((w) => Math.abs(w.a[0] - w.b[0]) + Math.abs(w.a[1] - w.b[1])));
    expect(longest).toBeLessThan(60);
  });

  it("gives the same layout a second time", () => {
    const again = layOutSchematic(r.design, sheet);
    expect(again.done).toBe(true);
    sameNets(d, again.design);
    const pos = (x: ElectronicsDesign) => x.sheets[0]!.symbols.map((s) => `${s.part}@${s.x},${s.y}`).sort();
    expect(pos(again.design)).toEqual(pos(r.design));
  });

  it("keeps a hand-drawn circuit's own wiring between loose parts", () => {
    const hand = sampleBoard();
    const out = layOutSchematic(hand, hand.sheets[0]!.id);
    if (out.done) sameNets(hand, out.design);
    else expect(out.design).toBe(hand);
  });
});
