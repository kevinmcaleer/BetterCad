import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { buildBlock, placeBlock } from "./blocks";
import { lookup } from "./blocks.test";
import { joinAll, joinPoint } from "./connect";
import { placePart } from "./edit";
import { RULES } from "./erc";
import { STARTER_BLOCKS } from "./library/blocks";
import { MISTAKES, mistakesDoc, mistakesText, reviewMistakes } from "./mistakes";
import { emptyDesign, type ElectronicsDesign } from "./model";
import { placedPins } from "./nets";
import { pointsJoined } from "./points";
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

  describe("a microcontroller board fed the wrong way", () => {
    const spec = (id: string) => STARTER_BLOCKS.find((b) => b.id === id)!;
    const power = (d: ElectronicsDesign) => reviewMistakes(d).find((m) => m.id === "module-power")!;
    const nano = () => placePart(emptyDesign(), "sh1", lookup("arduino-nano-esp32")!, { x: 0, y: 0 });
    /** Adds a piece and lets Join it for me hook it up. */
    const add = (d: ElectronicsDesign, id: string, at: [number, number]) => {
      const placed = placeBlock(d, "sh1", buildBlock(spec(id), lookup), at).design;
      return joinAll(placed, "sh1", placed.sheets[0]!.groups!.at(-1)!.id).design;
    };
    /** Joins the last piece's point to a pin of the board. */
    const toPin = (d: ElectronicsDesign, point: string, part: string, pin: string) => {
      const sheet = d.sheets[0]!;
      const from = pointsJoined(sheet, sheet.groups!.at(-1)!).find((x) => x.point.name === point)!.at;
      const to = placedPins(d).find((x) => x.part === part && x.name === pin)!.at;
      return joinPoint(d, "sh1", from, to);
    };

    it("is fine on USB power alone, and on a board with no power facts", () => {
      const a = nano();
      expect(power(add(a.design, "ultrasonic-header", [90, 40])).state).toBe("fine");
      const pico = placePart(emptyDesign(), "sh1", lookup("pico")!, { x: 0, y: 0 });
      expect(power(add(pico.design, "ultrasonic-header", [90, 40])).state).toBe("fine");
    });

    it("finds a supply below the input pin's range", () => {
      const a = nano();
      const d = toPin(placeBlock(a.design, "sh1", buildBlock(spec("battery-terminal"), lookup), [90, 90]).design, "BAT+", a.part.id, "VIN");
      const r = power(d);
      expect(r.state).toBe("found");
      expect(r.found).toEqual([`Battery pack terminal gives 3 to 5.5 V, and ${a.part.ref}'s VIN pin needs at least 6 V.`]);
    });

    it("finds a piece fed from a 5 V pin that is off until its pads are soldered", () => {
      const a = placePart(emptyDesign(), "sh1", lookup("arduino-nano-rp2040-connect")!, { x: 0, y: 0 });
      const r = power(add(a.design, "ultrasonic-header", [90, 40]));
      expect(r.found).toEqual([
        `${spec("ultrasonic-header").name} is fed from ${a.part.ref}'s VUSB pin, which is off until its pads under the board are soldered, and then has power only from USB.`,
      ]);
      // A 5 V battery pack is inside its VIN pin's 4 to 20 V.
      const b = placePart(emptyDesign(), "sh1", lookup("arduino-nano-rp2040-connect")!, { x: 0, y: 0 });
      const fed = toPin(placeBlock(b.design, "sh1", buildBlock(spec("battery-terminal"), lookup), [90, 90]).design, "BAT+", b.part.id, "VIN");
      expect(power(fed).state).toBe("fine");
    });

    it("finds a piece fed from the USB power pin on a board that runs from its input pin", () => {
      const a = nano();
      let d = add(a.design, "ultrasonic-header", [90, 40]);
      d = toPin(placeBlock(d, "sh1", buildBlock(spec("battery-terminal"), lookup), [90, 90]).design, "BAT+", a.part.id, "VIN");
      const r = power(d);
      expect(r.found).toContain(
        `${spec("ultrasonic-header").name} is fed from ${a.part.ref}'s VUSB pin, which has no power while the board runs from its VIN pin.`,
      );
    });
  });
});
