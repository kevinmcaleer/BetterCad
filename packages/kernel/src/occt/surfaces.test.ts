import { beforeAll, describe, expect, it } from "vitest";
import { loadOCCT, type OC } from "./oc";
import { box, cylinder, elements, fillet, measure, valid } from "./shapes";
import { isSurface, openEdges, sheetOf, thicken } from "./surfaces";
import { KernelError } from "../errors";

let oc: OC;
beforeAll(async () => {
  oc = await loadOCCT();
}, 60_000);

/** A 20 × 10 × 5 box: faces 0 and 1 are the X ends, 2 and 3 the Y sides, 4 the bottom, 5 the top. */
const plate = () => box(oc, { x: 20, y: 10, z: 5 });

describe("surfaces from faces", () => {
  it("copies one face as a surface with four open edges", () => {
    const s = sheetOf(oc, plate(), [5], 0);
    expect(isSurface(oc, s)).toBe(true);
    const m = measure(oc, s);
    expect(m.area).toBeCloseTo(200, 6);
    expect(m.faces).toBe(1);
    expect(openEdges(oc, s)).toHaveLength(4);
  });
  it("keeps faces that touch joined", () => {
    const s = sheetOf(oc, plate(), [0, 2, 4], 0);
    expect(measure(oc, s).area).toBeCloseTo(350, 6);
    expect(elements(oc, s, "shell")).toHaveLength(1);
    // Three faces round a corner share three edges; the other six are open.
    expect(openEdges(oc, s)).toHaveLength(6);
  });
  it("offsets a face along its normal, out and in", () => {
    expect(measure(oc, sheetOf(oc, plate(), [5], 2)).bbox.min[2]).toBeCloseTo(7, 6);
    expect(measure(oc, sheetOf(oc, plate(), [5], -2)).bbox.max[2]).toBeCloseTo(3, 6);
  });
  it("stretches creased faces so they still meet when offset", () => {
    const s = sheetOf(oc, plate(), [0, 2, 4], 2);
    // x = -12: 12 × 7, y = -7: 22 × 7, z = -2: 22 × 12.
    expect(measure(oc, s).area).toBeCloseTo(84 + 154 + 264, 4);
    expect(openEdges(oc, s)).toHaveLength(6);
  });
  it("offsets a round wall", () => {
    const cyl = cylinder(oc, { x: 20, y: 20, z: 30 });
    const wall = elements(oc, cyl, "face").findIndex((f) => measure(oc, f).area > 1000);
    expect(measure(oc, sheetOf(oc, cyl, [wall], 2)).area).toBeCloseTo(2 * Math.PI * 12 * 30, 3);
    expect(openEdges(oc, sheetOf(oc, cyl, [wall], 0))).toHaveLength(2);
  });
  it("says when a face is gone or none is picked", () => {
    expect(() => sheetOf(oc, plate(), [99], 0)).toThrow(KernelError);
    expect(() => sheetOf(oc, plate(), [], 0)).toThrow(/at least one face/);
  });
});

describe("thicken", () => {
  it("makes a flat face a slab, either side or both", () => {
    const top = sheetOf(oc, plate(), [5], 0);
    const out = thicken(oc, top, 2, "out");
    expect(valid(oc, out)).toBe(true);
    expect(measure(oc, out).volume).toBeCloseTo(400, 5);
    expect(measure(oc, out).bbox.max[2]).toBeCloseTo(7, 5);
    const inward = measure(oc, thicken(oc, top, 2, "in"));
    expect(inward.volume).toBeCloseTo(400, 5);
    expect(inward.bbox.min[2]).toBeCloseTo(3, 5);
    const both = measure(oc, thicken(oc, top, 2, "both"));
    expect(both.volume).toBeCloseTo(400, 5);
    expect([both.bbox.min[2], both.bbox.max[2]].map((v) => Math.round(v * 1e4) / 1e4)).toEqual([4, 6]);
    expect(both.solids).toBe(1);
  });
  it("makes a round wall a tube", () => {
    const cyl = cylinder(oc, { x: 20, y: 20, z: 30 });
    const wall = elements(oc, cyl, "face").findIndex((f) => measure(oc, f).area > 1000);
    const tube = thicken(oc, sheetOf(oc, cyl, [wall], 0), 2, "out");
    expect(valid(oc, tube)).toBe(true);
    expect(measure(oc, tube).volume).toBeCloseTo(Math.PI * (144 - 100) * 30, 2);
  });
  it("thickens a smooth run of faces", () => {
    const b = fillet(oc, box(oc, { x: 20, y: 20, z: 10 }), [0, 1, 2, 3], 2);
    const faces = elements(oc, b, "face");
    const top = faces.map((f, i) => (measure(oc, f).bbox.max[2] > 9.9 && measure(oc, f).bbox.min[2] > 0.1 ? i : -1)).filter((i) => i >= 0);
    const s = sheetOf(oc, b, top, 0);
    const out = thicken(oc, s, 1, "out");
    expect(valid(oc, out)).toBe(true);
    expect(measure(oc, out).solids).toBe(1);
    expect(measure(oc, out).volume).toBeGreaterThan(measure(oc, s).area * 0.99);
  });
  it("mitres a creased surface's corners", () => {
    const s = sheetOf(oc, plate(), [0, 2, 4], 0);
    const out = thicken(oc, s, 2, "out");
    expect(valid(oc, out)).toBe(true);
    // The 22 × 12 × 7 block less the 20 × 10 × 5 it wraps.
    expect(measure(oc, out).volume).toBeCloseTo(22 * 12 * 7 - 1000, 3);
    const inward = thicken(oc, s, 1, "in");
    // The block less the 19 × 9 × 4 left inside the walls.
    expect(measure(oc, inward).volume).toBeCloseTo(1000 - 19 * 9 * 4, 3);
  });
  it("refuses a solid, and a thickness of nothing", () => {
    expect(() => thicken(oc, plate(), 2)).toThrow(/already solid/);
    expect(() => thicken(oc, sheetOf(oc, plate(), [5], 0), 0)).toThrow(/above 0 mm/);
  });
});
