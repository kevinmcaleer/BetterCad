import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { boardPads } from "../board";
import type { ElectronicsDesign } from "../model";
import { addText } from "./route";
import {
  SILK_HOUSES,
  autoCounts,
  clearAuto,
  labelBoard,
  labelPieces,
  labelPins,
  pieceWords,
  pinWords,
  printProblems,
  sizeFor,
  textBox,
  tidySilk,
} from "./silk";

/** The motor shield sample (#964): a board made from blocks, laid out, with headers and screw terminals. */
const sample = (name: string): ElectronicsDesign =>
  JSON.parse(readFileSync(join(__dirname, `../../../../fixtures/electronics/${name}.design.json`), "utf8")) as ElectronicsDesign;
const shield = () => sample("motor-shield");
const silk = (d: ElectronicsDesign) => d.board!.texts.filter((t) => t.layer.startsWith("silk"));
const overPad = (d: ElectronicsDesign) => {
  const pads = boardPads(d);
  return silk(d).filter((t) => {
    const b = textBox(t);
    return pads.some((p) => p.at[0] > b.x1 && p.at[0] < b.x2 && p.at[1] > b.y1 && p.at[1] < b.y2);
  });
};

describe("silkscreen helpers (#1084)", () => {
  it("labels connector pins with what is on them, clear of every pad", () => {
    // The robot board from blocks: servo headers, a battery socket, motor terminals.
    const d = sample("robot-blocks");
    const before = silk(d).length;
    const r = labelPins(d);
    expect(r.made).toBeGreaterThan(10);
    // A motor's two pads count as a connector too.
    expect(labelPins(shield()).made).toBeGreaterThan(1);
    const made = silk(r.design).filter((t) => t.id.startsWith("sk-pin:"));
    expect(made.length).toBe(r.made);
    expect(silk(r.design).length).toBe(before + r.made);
    expect(overPad(r.design).filter((t) => t.id.startsWith("sk-"))).toEqual([]);
    // No label is a net's inner name or empty.
    for (const t of made) expect(t.text).toMatch(/^[^.$]+$/);
    // Made again, they are replaced, not doubled.
    expect(labelPins(r.design).design.board!.texts.length).toBe(r.design.board!.texts.length);
  });

  it("prints each piece's name by its parts, and the board's name in a corner", () => {
    const d = shield();
    const named = labelPieces(d);
    expect(named.made).toBeGreaterThan(0);
    const blocks = d.sheets.flatMap((s) => s.groups ?? []).filter((g) => g.block).length;
    expect(named.made + named.left).toBe(blocks);
    const titled = labelBoard(named.design, "Motor shield", "v1");
    expect(titled.made).toBe(1);
    expect(titled.design.board!.texts.find((t) => t.id === "sk-title")!.text).toBe("Motor shield v1");
    expect(autoCounts(titled.design)).toEqual({ pins: 0, pieces: named.made, title: true });
    expect(overPad(titled.design).filter((t) => t.id.startsWith("sk-"))).toEqual([]);
    // Your own text is never taken away with the labels made here.
    const own = addText(titled.design, 1, 1, "Hello");
    expect(silk(clearAuto(own)).map((t) => t.text)).toEqual([...silk(d).map((t) => t.text), "Hello"]);
  });

  it("tidies a text off a pad, and says when one has nowhere to go", () => {
    const d = shield();
    const pad = boardPads(d)[0]!;
    const on = addText(d, pad.at[0] - 0.5, pad.at[1] - 0.3, "MOVE ME", "silk-top", 1);
    expect(overPad(on).some((t) => t.text === "MOVE ME")).toBe(true);
    const r = tidySilk(on);
    const id = on.board!.texts.find((t) => t.text === "MOVE ME")!.id;
    expect([...r.moved, ...r.stuck]).toContain(id);
    if (r.moved.includes(id)) expect(overPad(r.design).some((t) => t.text === "MOVE ME")).toBe(false);
  });

  it("checks text against both houses' limits, as read from their pages", () => {
    expect(SILK_HOUSES.map((h) => [h.name, h.height, h.stroke])).toEqual([
      ["PCBWay", 0.8, 0.15],
      ["JLCPCB", 1, 0.15],
    ]);
    const bare = { ...shield(), board: { ...shield().board!, texts: [] } };
    const at = (size: number) => printProblems(addText(bare, 5, 5, "Robot", "silk-top", size)).map((p) => p.house);
    // A text's capitals are 72% of its size: size 1 prints 0.72 mm capitals, under both houses' smallest.
    expect(at(1)).toEqual(["PCBWay", "JLCPCB"]);
    // 1.2 gives 0.86 mm: PCBWay prints it, JLCPCB's standard silkscreen starts at 1 mm.
    expect(at(1.2)).toEqual(["JLCPCB"]);
    expect(at(sizeFor(1))).toEqual([]);
    expect(printProblems(addText(bare, 5, 5, "Robot", "silk-top", 1))[0]!.why).toBe("its capitals are 0.72 mm tall, and PCBWay prints from 0.8 mm");
    // The labels written here are big enough for both.
    expect(printProblems(labelBoard(labelPins(bare).design, "Robot", "v1").design)).toEqual([]);
  });

  it("shortens names for the board", () => {
    expect(pieceWords("Two DC motors (DRV8833)")).toBe("Two DC motors");
    expect(pieceWords("Ultrasonic sensor header (HC-SR04)")).toBe("Ultrasonic sensor.");
    expect(pinWords("MD1.AIN1")).toBe("AIN1");
    expect(pinWords("+5V")).toBe("5V");
    expect(pinWords("N$12")).toBe("");
  });
});
