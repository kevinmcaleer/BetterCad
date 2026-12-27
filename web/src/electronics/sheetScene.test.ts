import { describe, expect, it } from "vitest";
import { BASICS, addBus, addBusEntry, addLabel, addNoConnect, addNote, addWire, emptyDesign, placePart } from "@bettercad/electronics";
import { robotBlocksBoard } from "@bettercad/electronics/sample-blocks";
import { layOutSchematic } from "@bettercad/electronics/schematicLayout";
import { COLOURS } from "@bettercad/ui";
import { pdfContent } from "../drawing/export/pdf";
import { sceneSvg } from "../drawing/export/svg";
import { printPages } from "./ExportSchematic";
import { MIN_SCALE, schematicPages, schematicScene } from "./sheetScene";

function circuit() {
  let d = emptyDesign();
  d = placePart(d, "sh1", BASICS.resistor!(), { x: -25.4, y: 0 }).design;
  d = placePart(d, "sh1", BASICS.led!(), { x: 0, y: 0, rot: 90 }).design;
  d = placePart(d, "sh1", BASICS.gnd!(), { x: 0, y: -10.16 }).design;
  d = addWire(d, "sh1", [-25.4, 3.81], [0, 3.81]);
  d = addLabel(d, "sh1", "LED_A", -12.7, 3.81);
  return addNoConnect(d, "sh1", -25.4, -3.81);
}

describe("a schematic on paper", () => {
  const d = circuit();
  const scene = schematicScene(d, d.sheets[0]!, { size: "A4", title: { title: "Blinky", author: "Ada", date: "2026-11-24" } });

  it("is a sheet at its true size with a schematic's title block: board, page, who, revision, date and size", () => {
    expect([scene.w, scene.h]).toEqual([297, 210]);
    const words = scene.labels.map((l) => l.text);
    expect(words).toEqual(expect.arrayContaining(["Board", "Blinky", "Drawn by", "Ada", "Rev", "2026-11-24", "A4", "1 of 1", "Sheet 1"]));
    // A schematic has no scale to measure from and no projection: those belong on a part's drawing.
    expect(words).not.toEqual(expect.arrayContaining(["Scale"]));
    expect(words).not.toEqual(expect.arrayContaining(["Projection"]));
  });

  it("draws the parts' names and values, the net label and the wires inside the frame", () => {
    const words = scene.labels.filter((l) => l.layer === "visible").map((l) => l.text);
    expect(words).toEqual(expect.arrayContaining(["R1", "D1", "LED_A", "GND", BASICS.resistor!().value]));
    const lines = scene.strokes.filter((s) => s.layer === "visible");
    expect(lines.length).toBeGreaterThan(10);
    for (const s of lines) {
      const pts = s.curve.kind === "line" ? [s.curve.a, s.curve.b] : s.curve.kind === "poly" ? s.curve.pts : [s.curve.c];
      for (const p of pts) {
        expect(p[0]).toBeGreaterThan(10);
        expect(p[0]).toBeLessThan(287);
        expect(p[1]).toBeGreaterThan(10);
        expect(p[1]).toBeLessThan(200);
      }
    }
  });

  it("grows a small circuit to fill the page, up to twice full size", () => {
    const r1 = scene.labels.find((l) => l.text === "R1")!;
    expect(r1.size).toBeCloseTo(1.27 * 2, 5);
  });

  it("draws in the screen's colours, or all in black", () => {
    const wire = COLOURS.light["ec-wire"];
    const part = COLOURS.light["ec-symbol"];
    expect(scene.strokes.some((x) => x.colour === wire)).toBe(true);
    expect(scene.strokes.some((x) => x.colour === part)).toBe(true);
    expect(scene.labels.find((l) => l.text === "LED_A")!.colour).toBe(wire);
    expect(pdfContent(scene, [])).toContain(`${[1, 3, 5].map((i) => Math.round((parseInt(wire.slice(i, i + 2), 16) / 255) * 1000) / 1000).join(" ")} RG`);
    const black = schematicScene(d, d.sheets[0]!, { size: "A4", title: {}, colour: false });
    expect(black.strokes.every((x) => !x.colour)).toBe(true);
    expect(black.labels.every((l) => !l.colour)).toBe(true);
  });

  it("writes an SVG whose text is still text", () => {
    const svg = sceneSvg(scene);
    expect(svg).toContain('width="297mm" height="210mm"');
    expect(svg).toMatch(/<text class="visible"[^>]*>LED_A<\/text>/);
    expect(svg).toMatch(/<text class="visible"[^>]*>R1<\/text>/);
  });
});

describe("notes on paper (#733)", () => {
  it("prints a sheet's text, boxes and circles in the PDF and SVG", () => {
    let d = circuit();
    d = addNote(d, "sh1", { kind: "text", x: -25.4, y: 12.7, text: "Status light", size: 1.27 }).design;
    d = addNote(d, "sh1", { kind: "rect", x1: -30, y1: -12, x2: 5, y2: 8, fill: false }).design;
    d = addNote(d, "sh1", { kind: "circle", cx: 0, cy: 3.81, r: 2 }).design;
    const scene = schematicScene(d, d.sheets[0]!, { size: "A4", title: { title: "Blinky" } });
    expect(scene.labels.map((l) => l.text)).toContain("Status light");
    expect(scene.strokes.some((s) => s.curve.kind === "circle")).toBe(true);
    expect(sceneSvg(scene)).toContain("Status light");
  });
});

describe("a bus on paper (#756)", () => {
  it("prints the bus heavier than a wire, with its name and entries", () => {
    let d = circuit();
    const made = addBus(d, "sh1", [[-30.48, 10.16], [-30.48, -10.16]], "D[0..7]"); // prettier-ignore
    d = addBusEntry(made.design, "sh1", made.id, [-29, 0], "D0");
    const scene = schematicScene(d, d.sheets[0]!, { size: "A4", title: { title: "Bus", author: "Ada", date: "2026-11-27" } });
    expect(scene.labels.map((l) => l.text)).toEqual(expect.arrayContaining(["D[0..7]", "D0"]));
    const widths = scene.strokes.filter((s) => s.layer === "visible").map((s) => s.width);
    expect(Math.max(...widths)).toBeGreaterThan(0.5);
  });
});

describe("a big schematic on paper (#1005)", () => {
  const d = layOutSchematic(robotBlocksBoard(), robotBlocksBoard().sheets[0]!.id).design;
  const sheet = d.sheets[0]!;

  it("goes up to A3, then cuts into pages along the gaps between blocks, each named for what it shows", () => {
    const plans = schematicPages(d, sheet, "fit");
    expect(plans.length).toBeGreaterThan(1);
    expect(plans.every((p) => p.size === "A3" && p.region && p.name)).toBe(true);
    // One scale for all, and big enough to read.
    expect(new Set(plans.map((p) => p.scale)).size).toBe(1);
    expect(plans[0]!.scale!).toBeGreaterThanOrEqual(MIN_SCALE);
    // Every block on exactly one page.
    const pages = printPages(d, { paper: "fit", colour: true, title: { title: "Robot" } });
    expect(pages).toHaveLength(plans.length);
    for (const g of sheet.groups ?? []) {
      const on = pages.filter((p) => p.labels.some((l) => l.text === g.name && l.layer === "visible"));
      expect(on.length, g.name).toBeGreaterThanOrEqual(1);
    }
    expect(pages[1]!.labels.map((l) => l.text)).toContain(`2 of ${pages.length}`);
  });

  it("flags a wire cut at a page's edge with its net and the page it goes on to", () => {
    // A wire from the middle of the first page to the middle of the next, so one is cut whatever the layout.
    const [a, b] = schematicPages(d, sheet, "fit").map((p) => p.region!);
    const mid = (r: typeof a): [number, number] => [Math.round((r!.x1 + r!.x2) / 2 / 2.54) * 2.54, Math.round((r!.y1 + r!.y2) / 2 / 2.54) * 2.54];
    const [from, to] = [mid(a), mid(b)];
    let long = addWire(d, sheet.id, from, [to[0], from[1]]);
    long = addWire(long, sheet.id, [to[0], from[1]], to);
    long = addLabel(long, sheet.id, "LONG", from[0], from[1]);
    const pages = printPages(long, { paper: "fit", colour: true, title: { title: "Robot" } });
    const flags = pages.flatMap((p) => p.labels.map((l) => l.text)).filter((t) => /, page \d+$/.test(t));
    expect(flags.some((t) => /^LONG, page \d+$/.test(t))).toBe(true);
  });

  it("keeps a sheet on one page when it is asked for one size and reads there", () => {
    const small = circuit();
    expect(schematicPages(small, small.sheets[0]!, "A4")).toEqual([{ size: "A4" }]);
  });
});
