import type { TopoDS_Shape } from "replicad-opencascadejs";
import { beforeAll, describe, expect, it } from "vitest";
import { loadOCCT, type OC } from "./oc";
import { boundingBox, box, count, cylinder, elements, measure, place } from "./shapes";
import { extend, isSurface, mergeFaces, openEdges, ruledFrom, sheetOf, trim, untrim, withoutFaces } from "./surfaces";

let oc: OC;
beforeAll(async () => {
  oc = await loadOCCT();
}, 60_000);

const at = (shape: TopoDS_Shape, x: number, y: number, z: number) => place(oc, shape, { position: { x, y, z } });
/** The top of a 40 × 20 × 20 mm box, as a surface: x from -20 to 20, z = 20. */
const top = () => sheetOf(oc, box(oc, { x: 40, y: 20, z: 20 }), [5], 0);
/** The number of the open edge of `sheet` whose middle is nearest a point. */
function rim(sheet: TopoDS_Shape, near: [number, number, number]): number {
  const all = elements(oc, sheet, "edge");
  let best = -1;
  let off = Infinity;
  for (const e of openEdges(oc, sheet)) {
    const b = boundingBox(oc, e);
    const m = [(b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, (b.min[2] + b.max[2]) / 2];
    const d = Math.hypot(m[0]! - near[0], m[1]! - near[1], m[2]! - near[2]);
    if (d < off) [best, off] = [all.findIndex((x) => x.IsSame(e)), d];
  }
  return best;
}

describe("Trim (#877)", () => {
  const bar = () => at(box(oc, { x: 10, y: 60, z: 60 }), 0, 0, -10);

  it("splits a surface where a body crosses it and keeps every piece until one is picked", () => {
    const all = trim(oc, top(), bar());
    expect(count(oc, all, "face")).toBe(3);
    expect(measure(oc, all).area).toBeCloseTo(800, 4);
  });
  it("takes away the piece nearest each point picked", () => {
    const one = trim(oc, top(), bar(), [[15, 0, 20]]);
    expect(isSurface(oc, one)).toBe(true);
    expect(count(oc, one, "face")).toBe(2);
    expect(measure(oc, one).area).toBeCloseTo(500, 4);
    const ends = trim(oc, top(), bar(), [
      [15, 0, 20],
      [-15, 3, 20],
    ]);
    expect(count(oc, ends, "face")).toBe(1);
    expect(measure(oc, ends).area).toBeCloseTo(200, 4);
  });
  it("cuts with another surface", () => {
    const wall = at(sheetOf(oc, box(oc, { x: 40, y: 60, z: 60 }), [0], 0), 25, 0, -10);
    const b = boundingBox(oc, wall);
    expect(b.min[0]).toBeCloseTo(b.max[0], 6);
    const out = trim(oc, top(), wall, [[10, 0, 20]]);
    expect(measure(oc, out).area).toBeCloseTo(20 * (b.min[0] + 20), 4);
  });
  it("keeps the faces of one side together as one piece", () => {
    const open = withoutFaces(oc, box(oc, { x: 40, y: 20, z: 20 }), [5]);
    const wall = at(sheetOf(oc, box(oc, { x: 40, y: 60, z: 60 }), [0], 0), 20, 0, -10);
    const out = trim(oc, open, wall, [[15, 0, 0]]);
    // Half of an open box: half a floor, half of two walls, and one end.
    expect(measure(oc, out).area).toBeCloseTo(400 + 400 + 400 + 400, 4);
  });
  it("says so when the cut misses, takes everything, or the body is solid", () => {
    expect(() => trim(oc, top(), at(bar(), 100, 0, 0))).toThrow(/doesn't cut this surface in two/);
    expect(() =>
      trim(oc, top(), bar(), [
        [15, 0, 20],
        [-15, 0, 20],
        [0, 0, 20],
      ]),
    ).toThrow(/whole surface away/);
    expect(() => trim(oc, box(oc, { x: 40, y: 20, z: 20 }), bar())).toThrow(/Trim cuts surfaces/);
  });
});

describe("Extend (#879)", () => {
  it("carries a flat surface on past an edge", () => {
    for (const how of ["natural", "tangent"] as const) {
      const s = top();
      const out = extend(oc, s, [rim(s, [20, 0, 20])], 5, how);
      expect(count(oc, out, "face")).toBe(2);
      expect(openEdges(oc, out)).toHaveLength(6);
      expect(measure(oc, out).area).toBeCloseTo(900, 4);
      const b = boundingBox(oc, out);
      expect([b.min[0], b.max[0], b.min[2], b.max[2]].map((v) => Math.round(v * 1e4) / 1e4)).toEqual([-20, 25, 20, 20]);
    }
  });
  it("turns square to the surface, either way", () => {
    const s = top();
    const up = boundingBox(oc, extend(oc, s, [rim(s, [20, 0, 20])], 5, "perpendicular"));
    const down = boundingBox(oc, extend(oc, s, [rim(s, [20, 0, 20])], -5, "perpendicular"));
    expect(up.max[2] - up.min[2]).toBeCloseTo(5, 4);
    expect(down.max[2] - down.min[2]).toBeCloseTo(5, 4);
    expect(up.max[2]).not.toBeCloseTo(down.max[2], 1);
    expect(up.max[0]).toBeCloseTo(20, 4);
  });
  it("extends several edges in one go", () => {
    const s = top();
    const out = extend(oc, s, [rim(s, [20, 0, 20]), rim(s, [-20, 0, 20])], 5, "tangent");
    expect(measure(oc, out).area).toBeCloseTo(1000, 4);
  });
  it("follows a round wall on past its rim", () => {
    const c = cylinder(oc, { x: 20, y: 20, z: 30 });
    const caps = elements(oc, c, "face")
      .map((f, i) => ({ i, b: boundingBox(oc, f) }))
      .filter((f) => f.b.max[2] - f.b.min[2] < 1e-6)
      .map((f) => f.i);
    const wall = withoutFaces(oc, c, caps);
    const area = measure(oc, wall).area;
    for (const how of ["natural", "tangent"] as const) {
      const out = extend(oc, wall, [rim(wall, [0, 0, 30])], 5, how);
      const b = boundingBox(oc, out);
      expect(b.max[2]).toBeCloseTo(35, 3);
      expect(b.max[0]).toBeCloseTo(10, 3);
      expect(measure(oc, out).area / area).toBeCloseTo(35 / 30, 3);
      expect(openEdges(oc, out)).toHaveLength(2);
    }
  });
  it("says so for an edge that isn't open, a solid, or no distance", () => {
    const b = box(oc, { x: 40, y: 20, z: 20 });
    const open = withoutFaces(oc, b, [5]);
    const shared = elements(oc, open, "edge").findIndex((e) => !openEdges(oc, open).some((o) => o.IsSame(e)));
    expect(() => extend(oc, open, [shared], 5)).toThrow(/open edges/);
    expect(() => extend(oc, b, [0], 5)).toThrow(/Extend grows surfaces/);
    expect(() => extend(oc, top(), [0], 0)).toThrow(/above 0 mm/);
    expect(() => extend(oc, top(), [0], -5, "tangent")).toThrow(/above 0 mm/);
  });
});

describe("Untrim (#878) and Merge faces (#881)", () => {
  /** The top of the box with a 10 mm round hole trimmed out of its middle. */
  const holed = () => trim(oc, top(), at(cylinder(oc, { x: 10, y: 10, z: 40 }), 0, 0, 0), [[0, 0, 20]]);

  it("takes a hole out of a face from one click on its edge", () => {
    const h = holed();
    expect(measure(oc, h).area).toBeCloseTo(800 - Math.PI * 25, 3);
    const out = untrim(oc, h, [rim(h, [5, 0, 20])]);
    expect(count(oc, out, "face")).toBe(1);
    expect(measure(oc, out).area).toBeCloseTo(800, 4);
    expect(openEdges(oc, out)).toHaveLength(4);
  });
  it("leaves the outside of a face to Extend", () => {
    const h = holed();
    expect(() => untrim(oc, h, [rim(h, [20, 0, 20])])).toThrow(/outside of its face/);
    const b = box(oc, { x: 40, y: 20, z: 20 });
    expect(() => untrim(oc, withoutFaces(oc, b, [5]), [0])).toThrow(/open edges|outside/);
  });
  it("merges the faces a cut left on one plane", () => {
    const split = trim(oc, top(), at(box(oc, { x: 10, y: 60, z: 60 }), 0, 0, -10));
    expect(count(oc, split, "face")).toBe(3);
    const one = mergeFaces(oc, split);
    expect(count(oc, one, "face")).toBe(1);
    expect(measure(oc, one).area).toBeCloseTo(800, 4);
    expect(() => mergeFaces(oc, box(oc, { x: 40, y: 20, z: 20 }))).toThrow(/nothing to merge/);
  });
});

describe("Ruled surface (#872)", () => {
  /** The number of the box edge whose middle is at a point. */
  const edgeAt = (shape: TopoDS_Shape, near: [number, number, number]) =>
    elements(oc, shape, "edge").findIndex((e) => {
      const b = boundingBox(oc, e);
      return Math.hypot((b.min[0] + b.max[0]) / 2 - near[0], (b.min[1] + b.max[1]) / 2 - near[1], (b.min[2] + b.max[2]) / 2 - near[2]) < 1e-6;
    });

  it("stands a strip square to a face, or carries on along it, from a solid's edge", () => {
    const b = box(oc, { x: 40, y: 20, z: 20 });
    const up = ruledFrom(oc, b, [edgeAt(b, [20, 0, 20])], 5, "normal");
    expect(isSurface(oc, up)).toBe(true);
    expect(measure(oc, up).area).toBeCloseTo(100, 4);
    const bu = boundingBox(oc, up);
    const along = boundingBox(oc, ruledFrom(oc, b, [edgeAt(b, [20, 0, 20])], 5, "tangent"));
    // One is a wall 5 mm tall or wide at x = 20; the other lies flat, 5 mm beyond the edge.
    const spans = [bu, along].map((x) => [x.max[0] - x.min[0], x.max[2] - x.min[2]].map((v) => Math.round(v * 1e4) / 1e4));
    expect(spans).toEqual(
      expect.arrayContaining([
        [0, 5],
        [5, 0],
      ]),
    );
  });
  it("leans by an angle", () => {
    const b = box(oc, { x: 40, y: 20, z: 20 });
    const s = boundingBox(oc, ruledFrom(oc, b, [edgeAt(b, [20, 0, 20])], 10, "normal", 30));
    const spans = [s.max[0] - s.min[0], s.max[2] - s.min[2]].sort((p, q) => p - q);
    expect(spans[0]).toBeCloseTo(5, 4);
    expect(spans[1]).toBeCloseTo(10 * Math.cos(Math.PI / 6), 4);
  });
  it("joins the strips of edges round a rim into one surface", () => {
    const c = cylinder(oc, { x: 20, y: 20, z: 30 });
    const out = ruledFrom(oc, c, [edgeAt(c, [0, 0, 30])], 4, "tangent");
    expect(measure(oc, out).area).toBeCloseTo(2 * Math.PI * 10 * 4, 2);
    // Leaning 30° it is the side of a cone: slant 4 mm, from 10 mm radius to 12 mm.
    const cone = ruledFrom(oc, c, [edgeAt(c, [0, 0, 30])], 4, "tangent", 30);
    expect(measure(oc, cone).area / (Math.PI * 22 * 4)).toBeCloseTo(1, 3);
    expect(openEdges(oc, cone)).toHaveLength(4);
    expect(() => ruledFrom(oc, c, [0], 0)).toThrow(/needs a distance/);
    expect(() => ruledFrom(oc, c, [], 4)).toThrow(/at least one edge/);
  });
});
