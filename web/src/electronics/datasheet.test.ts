import { describe, expect, it } from "vitest";
import { sampleBoard } from "@bettercad/electronics/sample";
import { motorShield } from "@bettercad/electronics/sample-standards";
import type { ElectronicsDesign } from "@bettercad/electronics";
import { sceneSvg } from "../drawing/export/svg";
import { datasheetFacts, datasheetScenes, voltsOf, wrap } from "./datasheet";

const words = (scenes: ReturnType<typeof datasheetScenes>) => scenes.flatMap((s) => s.labels.map((l) => l.text)).join("\n");

describe("a board's datasheet (#1004)", () => {
  const d = sampleBoard();
  const facts = datasheetFacts(d, "Pico rover")!;

  it("reads voltages from rail names, and says nothing when the name doesn't", () => {
    expect(voltsOf("+3V3")).toBe("3.3 V");
    expect(voltsOf("+5V")).toBe("5 V");
    expect(voltsOf("VCC_12V")).toBe("12 V");
    expect(voltsOf("GND")).toBe("0 V");
    expect(voltsOf("VBUS")).toBe("");
    expect(voltsOf("SERVO1")).toBe("");
  });

  it("gives the board's size, layers and mounting holes from its bottom left corner", () => {
    expect([facts.size.w, facts.size.h]).toEqual([60, 80]);
    expect(facts.holes).toHaveLength(4);
    expect(facts.holes.map((h) => [h.x, h.y]).sort()).toEqual(
      [
        [4, 4],
        [4, 76],
        [56, 4],
        [56, 76],
      ].sort(),
    );
    expect(facts.summary).toContain("60 mm × 80 mm");
    expect(facts.summary).toContain("4 mounting holes");
  });

  it("lists the power rails with ground last, and every connector's pins and nets", () => {
    const rails = facts.power.map((r) => r.net);
    expect(rails).toContain("GND");
    expect(rails[rails.length - 1]).toBe("GND");
    const refs = facts.connectors.map((c) => c.ref);
    expect(refs).toEqual(expect.arrayContaining(["J1", "J2"]));
    const j2 = facts.connectors.find((c) => c.ref === "J2")!;
    expect(j2.pins.length).toBeGreaterThan(10);
    expect(j2.pins.some((p) => p.net === "GND")).toBe(true);
  });

  it("lists every real part once, with its library description where nothing else says what it is for", () => {
    const listed = facts.parts.flatMap((r) => r.refs).sort();
    const real = d.parts.filter((p) => !p.ref.startsWith("#")).map((p) => p.ref);
    expect(listed).toEqual([...real].sort());
    const driver = facts.parts.find((r) => r.name.includes("L293D"))!;
    expect(driver.purpose).toBe(d.defs[d.parts.find((p) => p.ref === driver.refs[0])!.def]!.description);
  });

  it("says what a board built to a standard is, and uses the blocks' notes for what parts are for", () => {
    const shield = motorShield(false).design;
    const f = datasheetFacts(shield, "Motor shield")!;
    expect(f.does.join(" ")).toMatch(/Arduino Uno shield/);
    expect(f.does.join(" ")).toMatch(/circuit blocks/);
    const notes = shield.sheets.flatMap((s) => (s.groups ?? []).flatMap((g) => Object.values(g.block?.notes ?? {})));
    if (notes.length) expect(f.parts.some((r) => r.purpose && notes.includes(r.purpose))).toBe(true);
  });

  it("puts a part's own note and Ask AI's brief first", () => {
    const one = d.parts.find((p) => p.ref === "R1") ?? d.parts.find((p) => !p.ref.startsWith("#"))!;
    const noted = {
      ...d,
      parts: d.parts.map((p) => (p.id === one.id ? { ...p, note: "Sets the power light's current" } : p)),
      brief: { asked: "A rover with two motors", review: { does: "Drives two motors and two servos from a Pico." } },
    } as ElectronicsDesign;
    const f = datasheetFacts(noted, "Pico rover")!;
    expect(f.does[0]).toBe("Drives two motors and two servos from a Pico.");
    expect(f.parts.find((r) => r.refs.includes(one.ref))!.purpose).toBe("Sets the power light's current");
  });

  it("has no datasheet without a board", () => {
    expect(datasheetFacts({ ...d, board: undefined }, "x")).toBeNull();
  });

  it("lays every section out on A4 pages, inside the margins, with a page count on each", () => {
    const pages = datasheetScenes(facts, { date: "2026-12-22" });
    expect(pages.length).toBeGreaterThanOrEqual(1);
    for (const p of pages) {
      expect([p.w, p.h]).toEqual([210, 297]);
      for (const l of p.labels) {
        expect(l.at[0]).toBeGreaterThanOrEqual(10);
        expect(l.at[0]).toBeLessThanOrEqual(200);
        expect(l.at[1]).toBeGreaterThanOrEqual(8);
        expect(l.at[1]).toBeLessThanOrEqual(290);
      }
      expect(sceneSvg(p)).toContain("<svg");
    }
    const all = words(pages);
    for (const head of ["Pico rover", "Size and mounting holes", "Power", "Pinout", "Parts", "What it is for"]) expect(all).toContain(head);
    expect(all).toContain(`Page ${pages.length} of ${pages.length}. Made with BetterCad`);
  });

  it("carries a long table over to the next page under its heads again", () => {
    const many = {
      ...facts,
      parts: Array.from({ length: 120 }, (_, i) => ({ refs: [`R${i + 1}`], value: "10 kΩ", name: "Resistor", purpose: "Pulls a line up", fitted: true })),
    };
    const pages = datasheetScenes(many);
    expect(pages.length).toBeGreaterThan(2);
    const last = pages[pages.length - 1]!.labels.map((l) => l.text);
    expect(last).toContain("What it is for");
    expect(last).toContain("R120");
  });

  it("puts the board's picture on the first page when there is one", () => {
    const picture = { data: "data:image/jpeg;base64,AAAA", px: { w: 600, h: 800 } };
    const [first] = datasheetScenes(facts, { picture });
    expect(first!.images).toHaveLength(1);
    const im = first!.images![0]!;
    expect(im.w / im.h).toBeCloseTo(60 / 80, 3);
  });

  it("wraps text to a width", () => {
    const lines = wrap("one two three four five six seven eight nine ten", 3, 20);
    expect(lines.length).toBeGreaterThan(1);
    for (const l of lines) expect(l.length).toBeLessThanOrEqual(Math.floor(20 / (3 * 0.53)));
  });
});
