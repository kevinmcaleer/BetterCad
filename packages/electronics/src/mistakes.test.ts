import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { RULES } from "./erc";
import { MISTAKES, mistakesDoc, mistakesText, reviewMistakes } from "./mistakes";
import type { ElectronicsDesign } from "./model";
import { BOARD_RULES } from "./pcb/drc";

const sample = (name: string): ElectronicsDesign =>
  JSON.parse(readFileSync(join(__dirname, `../../../fixtures/electronics/${name}.design.json`), "utf8")) as ElectronicsDesign;
const DOC = join(__dirname, "../../../docs/electronics-mistakes.md");

describe("common design mistakes (#1095)", () => {
  it("is one list, each item with a name, a why, a way it is found and a fix", () => {
    expect(MISTAKES.length).toBeGreaterThanOrEqual(16);
    expect(new Set(MISTAKES.map((m) => m.id)).size).toBe(MISTAKES.length);
    for (const m of MISTAKES) {
      expect(m.name.length, m.id).toBeGreaterThan(8);
      expect(m.why, m.id).toMatch(/\.$/);
      expect(m.fix, m.id).toMatch(/\.$/);
      expect(m.found.length, m.id).toBeGreaterThan(0);
    }
  });

  it("names only rules that exist, so an item a rule can prove is never left to a guess", () => {
    const sch = new Set(RULES.map((r) => r.id as string));
    const brd = new Set(BOARD_RULES.map((r) => r.id as string));
    const design = new Set(["no-purpose", "led-resistor", "reverse-battery", "decoupling"]);
    for (const m of MISTAKES)
      for (const f of m.found) {
        if (f.by === "schematic") for (const r of f.rules) expect(sch.has(r), `${m.id}: ${r}`).toBe(true);
        if (f.by === "board") for (const r of f.rules) expect(brd.has(r), `${m.id}: ${r}`).toBe(true);
        if (f.by === "design") for (const r of f.rules) expect(design.has(r), `${m.id}: ${r}`).toBe(true);
        if (f.by === "ai") expect(f.look.length, m.id).toBeGreaterThan(40);
      }
  });

  it("reviews a board: what the rules prove is found or fine, and the rest says what to look at", () => {
    const r = reviewMistakes(sample("robot-blocks"));
    expect(r.map((x) => x.id)).toEqual(MISTAKES.map((m) => m.id));
    const by = new Map(r.map((x) => [x.id, x]));
    // The robot sample's boost is asked for more than it gives (#945).
    expect(by.get("supply-overload")!.state).toBe("found");
    expect(by.get("supply-overload")!.found[0]).toMatch(/gives about 1 A/);
    expect(r.filter((x) => x.state === "fine").length).toBeGreaterThan(2);
    expect(by.get("no-holes")!.state).toBe("found");
    // No rule can prove a shared ground: it is the AI's to judge, with what to look at.
    expect(by.get("shared-ground")).toMatchObject({ state: "judge", found: [] });
    expect(by.get("shared-ground")!.look).toMatch(/ground/);
    const text = mistakesText(r);
    expect(text.split("\n")).toHaveLength(MISTAKES.length);
    expect(text).toMatch(/A regulator asked for too much current: FOUND\./);
    expect(text).toMatch(/: fine\.$/m);
  });

  it("waits for a board before it judges the board", () => {
    const d = sample("robot-blocks");
    delete d.board;
    const by = new Map(reviewMistakes(d).map((x) => [x.id, x]));
    for (const id of ["thin-track", "connector-inside", "no-holes", "no-test-points", "silk-over-pads"]) expect(by.get(id)!.state, id).toBe("later");
    // A mistake the schematic can show is still found without one.
    expect(by.get("supply-overload")!.state).toBe("found");
  });

  it("is a page of the docs, written from the list", () => {
    const doc = mistakesDoc();
    if (process.env.UPDATE_GOLDEN || !existsSync(DOC)) writeFileSync(DOC, doc);
    expect(readFileSync(DOC, "utf8")).toBe(doc);
    for (const m of MISTAKES) expect(doc).toContain(m.name);
  });
});
