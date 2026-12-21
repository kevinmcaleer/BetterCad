import type { TopoDS_Shape } from "replicad-opencascadejs";
import { beforeAll, describe, expect, it } from "vitest";
import { loadOCCT, type OC } from "./oc";
import { boolean, boundingBox, box, chamfer, count, cylinder, elements, fillet, measure, place } from "./shapes";
import { deleteFaces } from "./surfaces";

let oc: OC;
beforeAll(async () => {
  oc = await loadOCCT();
}, 60_000);

const cube = () => box(oc, { x: 20, y: 20, z: 20 });
/** The number of the upright edge of a shape nearest x, y. */
const upright = (s: TopoDS_Shape, x: number, y: number) =>
  elements(oc, s, "edge").findIndex((e) => {
    const b = boundingBox(oc, e);
    return (
      b.max[2] - b.min[2] > 15 && Math.abs(b.min[0] - x) < 0.1 && Math.abs(b.max[0] - x) < 0.1 && Math.abs(b.min[1] - y) < 0.1 && Math.abs(b.max[1] - y) < 0.1
    );
  });
/** The faces of a shape that the original cube did not have: none of their boxes is flat on a side of it. */
const added = (s: TopoDS_Shape, test: (b: ReturnType<typeof boundingBox>) => boolean) =>
  elements(oc, s, "face")
    .map((f, i) => ({ i, b: boundingBox(oc, f) }))
    .filter((f) => test(f.b))
    .map((f) => f.i);
const thin = (b: ReturnType<typeof boundingBox>) => [0, 1, 2].some((i) => b.max[i]! - b.min[i]! < 0.01);

describe("Delete face, healed (#884)", () => {
  it("takes a fillet off a box: the corner is sharp again", () => {
    const f = fillet(oc, cube(), [upright(cube(), 10, 10)], 3);
    expect(measure(oc, f).volume).toBeLessThan(7999);
    const round = added(f, (b) => !thin(b));
    expect(round).toHaveLength(1);
    const healed = deleteFaces(oc, f, round);
    expect(measure(oc, healed).volume).toBeCloseTo(8000, 3);
    expect(count(oc, healed, "face")).toBe(6);
  });
  it("takes a chamfer off", () => {
    const c = chamfer(oc, cube(), [upright(cube(), 10, 10)], 4);
    const slope = added(c, (b) => !thin(b));
    expect(slope).toHaveLength(1);
    const healed = deleteFaces(oc, c, slope);
    expect(measure(oc, healed).volume).toBeCloseTo(8000, 3);
    expect(count(oc, healed, "face")).toBe(6);
  });
  it("takes a boss off a box, and fills a hole", () => {
    const post = place(oc, cylinder(oc, { x: 8, y: 8, z: 10 }), { position: { x: 0, y: 0, z: 20 } });
    const bossed = boolean(oc, "join", cube(), [post]);
    const boss = added(bossed, (b) => b.max[2] > 20.01);
    expect(boss).toHaveLength(2);
    const flat = deleteFaces(oc, bossed, boss);
    expect(measure(oc, flat).volume).toBeCloseTo(8000, 2);
    expect(count(oc, flat, "face")).toBe(6);
    const drill = place(oc, cylinder(oc, { x: 8, y: 8, z: 40 }), { position: { x: 0, y: 0, z: -10 } });
    const holed = boolean(oc, "cut", cube(), [drill]);
    const bore = added(holed, (b) => !thin(b));
    expect(bore).toHaveLength(1);
    const filled = deleteFaces(oc, holed, bore);
    expect(measure(oc, filled).volume).toBeCloseTo(8000, 2);
    expect(count(oc, filled, "face")).toBe(6);
  });
  it("says so when the neighbours can't close the gap", () => {
    expect(() => deleteFaces(oc, cube(), [5])).toThrow(/can't close the gap/);
    expect(() => deleteFaces(oc, cube(), [])).toThrow(/at least one face/);
  });
});
