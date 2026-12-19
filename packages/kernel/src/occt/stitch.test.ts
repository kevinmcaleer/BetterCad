import { beforeAll, describe, expect, it } from "vitest";
import { loadOCCT, type OC } from "./oc";
import { box, count, cylinder, elements, measure, valid } from "./shapes";
import { isSurface, openEdges, patch, sheetOf, stitch, thicken, withoutFaces } from "./surfaces";

let oc: OC;
beforeAll(async () => {
  oc = await loadOCCT();
}, 60_000);

const faces = (n: number) => Array.from({ length: n }, (_x, i) => i);

describe("Unstitch (#880)", () => {
  it("leaves a body open where its faces were taken off", () => {
    const b = box(oc, { x: 20, y: 20, z: 20 });
    const open = withoutFaces(oc, b, [5]);
    expect(isSurface(oc, open)).toBe(true);
    expect(count(oc, open, "face")).toBe(5);
    expect(openEdges(oc, open)).toHaveLength(4);
    expect(measure(oc, open).area).toBeCloseTo(2000, 4);
    expect(() => withoutFaces(oc, b, faces(6))).toThrow(/every face/);
  });
});

describe("Stitch (#880)", () => {
  it("joins a lid back onto an open box and makes it solid", () => {
    const b = box(oc, { x: 20, y: 20, z: 20 });
    const solid = stitch(oc, withoutFaces(oc, b, [5]), sheetOf(oc, b, [5], 0));
    expect(valid(oc, solid)).toBe(true);
    expect(measure(oc, solid)).toMatchObject({ solids: 1, faces: 6 });
    expect(measure(oc, solid).volume).toBeCloseTo(8000, 4);
  });
  it("joins two surfaces that still leave an opening, as one surface", () => {
    const b = box(oc, { x: 20, y: 20, z: 20 });
    const out = stitch(oc, sheetOf(oc, b, [0], 0), sheetOf(oc, b, [5], 0));
    expect(isSurface(oc, out)).toBe(true);
    expect(count(oc, out, "face")).toBe(2);
    expect(openEdges(oc, out)).toHaveLength(6);
  });
  it("closes a gap inside the tolerance, and says so when it is wider", () => {
    const b = box(oc, { x: 20, y: 20, z: 20 });
    const lid = sheetOf(oc, b, [5], 0.05);
    const open = withoutFaces(oc, b, [5]);
    expect(() => stitch(oc, open, lid, 0.01)).toThrow(/don't meet within 0.01 mm/);
    expect(count(oc, stitch(oc, open, lid, 0.1), "solid")).toBe(1);
  });
  it("refuses a solid", () => {
    const b = box(oc, { x: 20, y: 20, z: 20 });
    expect(() => stitch(oc, b, sheetOf(oc, b, [5], 0))).toThrow(/joins surfaces/);
  });
});

describe("Patch (#871)", () => {
  it("fills a flat opening from one click on its rim, flat", () => {
    const b = box(oc, { x: 20, y: 20, z: 20 });
    const open = withoutFaces(oc, b, [5]);
    const rim = openEdges(oc, open)[0]!;
    const i = elements(oc, open, "edge").findIndex((e) => e.IsSame(rim));
    const p = patch(oc, open, [i]);
    expect(measure(oc, p)).toMatchObject({ solids: 0, faces: 1 });
    expect(measure(oc, p).area).toBeCloseTo(400, 4);
    expect(count(oc, stitch(oc, open, p), "solid")).toBe(1);
  });
  it("fills the round end of a tube", () => {
    const c = cylinder(oc, { x: 10, y: 10, z: 20 });
    const round = elements(oc, c, "face").findIndex((f) => measure(oc, f).area > 500);
    const tube = sheetOf(oc, c, [round], 0);
    const rim = openEdges(oc, tube)[0]!;
    const i = elements(oc, tube, "edge").findIndex((e) => e.IsSame(rim));
    const p = patch(oc, tube, [i]);
    expect(measure(oc, p).area).toBeCloseTo(Math.PI * 25, 3);
  });
  it("fills a loop that is not flat with a smooth face through its edges", () => {
    // The top and one side of a box off: the opening runs over the corner.
    const b = box(oc, { x: 20, y: 20, z: 20 });
    const open = withoutFaces(oc, b, [1, 5]);
    const rim = openEdges(oc, open)[0]!;
    const i = elements(oc, open, "edge").findIndex((e) => e.IsSame(rim));
    const p = patch(oc, open, [i]);
    expect(valid(oc, p)).toBe(true);
    expect(measure(oc, p).area).toBeGreaterThan(560);
    expect(measure(oc, p).area).toBeLessThan(800);
    const closed = stitch(oc, open, p, 0.05);
    expect(count(oc, closed, "solid")).toBe(1);
  });
  it("names the gap when the picked edges don't close", () => {
    const b = box(oc, { x: 20, y: 20, z: 20 });
    expect(() => patch(oc, b, [0, 1])).toThrow(/don't make a closed loop\. There is a gap at/);
  });
  it("thickens a patch like any surface", () => {
    const b = box(oc, { x: 20, y: 20, z: 20 });
    const open = withoutFaces(oc, b, [5]);
    const i = elements(oc, open, "edge").findIndex((e) => e.IsSame(openEdges(oc, open)[0]!));
    expect(measure(oc, thicken(oc, patch(oc, open, [i]), 2)).volume).toBeCloseTo(800, 3);
  });
});
