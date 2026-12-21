import type { TopoDS_Shape } from "replicad-opencascadejs";
import { beforeAll, describe, expect, it } from "vitest";
import { loadOCCT, type OC } from "./oc";
import { box, count, cylinder, measure, place } from "./shapes";
import { isSurface, sheetOf, splitAlong, splitBy, uncapped } from "./surfaces";

let oc: OC;
beforeAll(async () => {
  oc = await loadOCCT();
}, 60_000);

const at = (shape: TopoDS_Shape, x: number, y: number, z: number) => place(oc, shape, { position: { x, y, z } });
/** A 40 × 20 × 20 mm box standing on the floor, centred on the origin. */
const block = () => box(oc, { x: 40, y: 20, z: 20 });
/** The top of a box, as a flat surface at z = `z`. */
const flat = (x: number, y: number, z: number) => at(sheetOf(oc, box(oc, { x, y, z: 1 }), [5], 0), 0, 0, z - 1);

describe("Split body with a surface (#882)", () => {
  it("keeps the part of a solid on each side of a surface that cuts right through", () => {
    const cut = flat(60, 40, 5);
    const up = splitBy(oc, block(), cut, "front");
    const down = splitBy(oc, block(), cut, "back");
    expect(count(oc, up, "solid")).toBe(1);
    expect(measure(oc, up).volume).toBeCloseTo(40 * 20 * 15, 3);
    expect(measure(oc, down).volume).toBeCloseTo(40 * 20 * 5, 3);
  });
  it("says so when the surface stops short, and reaches through when asked to", () => {
    const short = flat(10, 10, 5);
    expect(() => splitBy(oc, block(), short, "front")).toThrow(/Extend the surface/);
    expect(measure(oc, splitBy(oc, block(), short, "back", true)).volume).toBeCloseTo(40 * 20 * 5, 3);
  });
  it("splits along a curved surface", () => {
    const wall = at(uncapped(oc, cylinder(oc, { x: 16, y: 16, z: 40 }), { across: [0, 0, 1] }), 0, 0, -10);
    const out = splitBy(oc, block(), wall, "front");
    const core = splitBy(oc, block(), wall, "back");
    expect(measure(oc, core).volume).toBeCloseTo(Math.PI * 64 * 20, 1);
    expect(measure(oc, out).volume).toBeCloseTo(40 * 20 * 20 - Math.PI * 64 * 20, 1);
  });
  it("splits a surface with a surface", () => {
    const sheet = flat(40, 20, 20);
    const wall = place(oc, flat(60, 60, 0), { position: { x: 5, y: 0, z: 0 }, rotation: { x: 0, y: 90, z: 0 } });
    const a = splitBy(oc, sheet, wall, "front");
    const b = splitBy(oc, sheet, wall, "back");
    expect(isSurface(oc, a)).toBe(true);
    expect(measure(oc, a).area + measure(oc, b).area).toBeCloseTo(800, 3);
    expect(Math.min(measure(oc, a).area, measure(oc, b).area)).toBeCloseTo(300, 3);
  });
  it("splits a surface along a plane", () => {
    const sheet = flat(40, 20, 20);
    const plane = { origin: { x: 5, y: 0, z: 0 }, normal: { x: 1, y: 0, z: 0 } };
    const front = splitAlong(oc, sheet, plane, "front");
    const back = splitAlong(oc, sheet, plane, "back");
    expect(measure(oc, front).area).toBeCloseTo(300, 3);
    expect(measure(oc, back).area).toBeCloseTo(500, 3);
    expect(isSurface(oc, back)).toBe(true);
    expect(() => splitAlong(oc, sheet, { ...plane, origin: { x: 50, y: 0, z: 0 } }, "front")).toThrow(/misses the body/);
  });
});
