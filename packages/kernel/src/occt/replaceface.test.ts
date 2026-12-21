import { beforeAll, describe, expect, it } from "vitest";
import { loadOCCT, type OC } from "./oc";
import { boundingBox, box, count, cylinder, elements, measure, place, valid } from "./shapes";
import { replaceFaces, sheetOf, uncapped } from "./surfaces";

let oc: OC;
beforeAll(async () => {
  oc = await loadOCCT();
}, 60_000);

const cube = () => box(oc, { x: 20, y: 20, z: 20 });
const top = (s = cube()) => elements(oc, s, "face").findIndex((f) => boundingBox(oc, f).min[2] > 19.9);
/** A flat surface `size` mm square, centred over the cube, at height z. */
const flat = (z: number, size = 60) => place(oc, sheetOf(oc, box(oc, { x: size, y: size, z: 1 }), [5], 0), { position: { x: 0, y: 0, z: z - 1 } });

describe("Replace face (#884)", () => {
  it("grows a box up to a surface above it", () => {
    const out = replaceFaces(oc, cube(), [top()], flat(26));
    expect(valid(oc, out)).toBe(true);
    expect(measure(oc, out).volume).toBeCloseTo(20 * 20 * 26, 2);
    expect(count(oc, out, "face")).toBe(6);
  });
  it("cuts a box back to a surface inside it", () => {
    const out = replaceFaces(oc, cube(), [top()], flat(12));
    expect(measure(oc, out).volume).toBeCloseTo(20 * 20 * 12, 2);
    expect(boundingBox(oc, out).max[2]).toBeCloseTo(12, 4);
  });
  it("ends a box on a round surface", () => {
    // A tube lying along y, 40 mm across, its axis 10 mm below the box's top: the top becomes its crest.
    const tube = place(oc, uncapped(oc, cylinder(oc, { x: 40, y: 40, z: 60 }), { across: [0, 0, 1] }), {
      position: { x: 0, y: 30, z: 10 },
      rotation: { x: 90, y: 0, z: 0 },
    });
    const out = replaceFaces(oc, cube(), [top()], tube);
    expect(valid(oc, out)).toBe(true);
    const b = boundingBox(oc, out);
    expect(b.max[2]).toBeCloseTo(30, 3);
    expect(b.min[2]).toBeCloseTo(0, 4);
    expect(measure(oc, out).volume).toBeGreaterThan(8000);
  });
  it("wants a surface that reaches right across, and extends one that doesn't when asked", () => {
    expect(() => replaceFaces(oc, cube(), [top()], flat(26, 10))).toThrow(/doesn't reach across/);
    const out = replaceFaces(oc, cube(), [top()], flat(26, 10), true);
    expect(measure(oc, out).volume).toBeCloseTo(20 * 20 * 26, 2);
  });
  it("says what is wrong with the picks", () => {
    expect(() => replaceFaces(oc, cube(), [], flat(26))).toThrow(/at least one face/);
    expect(() => replaceFaces(oc, flat(5), [0], flat(26))).toThrow(/needs a solid/);
  });
});
