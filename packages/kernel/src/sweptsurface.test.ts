import { beforeAll, describe, expect, it } from "vitest";
import { drawRectangle } from "@bettercad/sketch";
import { addExtrude, addFinish, addRevolve, addSketch, addStitch, addSurface, newDoc, updateSketch, type ModelDoc } from "./document";
import { loadOCCT, type OC } from "./occt/oc";
import { ModelBuilder } from "./occt/model";

let oc: OC;
beforeAll(async () => {
  oc = await loadOCCT();
}, 60_000);

/** A 10 × 30 mm rectangle from x = 5 to 15 on a world plane. */
function sketched(plane: "XY" | "XZ"): ModelDoc {
  const d = addSketch(newDoc(), { kind: "world", plane, offset: 0 }, "s1");
  return updateSketch(d, "s1", (s) => drawRectangle(s, [5, 0], [15, 30]).sketch);
}
const body = (doc: ModelDoc, id: string) => {
  const r = new ModelBuilder(oc).build(doc);
  const b = r.bodies.find((x) => x.id === id);
  return { failed: r.failed, measure: b?.measure, open: b?.mesh.open, mesh: b?.mesh };
};

describe("Extrude as a surface (#870)", () => {
  const extruded = (surface?: true) =>
    addExtrude(
      sketched("XY"),
      { sketch: "s1", seeds: [[10, 15]], distance: 20, direction: "one", operation: "new", ...(surface ? { surface } : {}) },
      "x1",
      "b1",
    );
  it("makes the walls with no end caps", () => {
    const s = body(extruded(true), "b1");
    expect(s.failed).toEqual([]);
    expect(s.measure).toMatchObject({ solids: 0, faces: 4, volume: 0 });
    // The outline is 80 mm round, 20 mm tall.
    expect(s.measure!.area).toBeCloseTo(1600, 4);
    expect(s.open).toBe(true);
    expect(body(extruded(), "b1").measure).toMatchObject({ solids: 1, faces: 6 });
  });
  it("thickens into a tube wall, and patches and stitches shut", () => {
    const tube = addFinish(extruded(true), { type: "thicken", part: "b1", refs: [], size: 1, side: "in" }, "t1");
    // 10 × 30 outside less 8 × 28 inside, 20 tall.
    expect(body(tube, "b1").measure!.volume).toBeCloseTo((300 - 224) * 20, 3);
    const m = body(extruded(true), "b1").mesh!;
    const uses = new Map<number, number>();
    for (const e of m.faceEdgeList ?? []) uses.set(e, (uses.get(e) ?? 0) + 1);
    const rims = [...uses].filter(([, n]) => n === 1).map(([e]) => e);
    expect(rims).toHaveLength(8);
    // One patch from one click: the loop that edge is on.
    let doc = addSurface(extruded(true), { part: "b1", refs: [rims[0]!], distance: 0, how: "patch" }, "p1", "cap");
    expect(body(doc, "cap").measure!.area).toBeCloseTo(300, 4);
    doc = addStitch(doc, "b1", ["cap"], 0.01, "st");
    expect(body(doc, "b1").measure).toMatchObject({ solids: 0, faces: 5 });
  });
  it("turns solid steps away, pointing at Thicken", () => {
    const doc = addFinish(extruded(true), { type: "shell", part: "b1", refs: [], size: 1 }, "sh");
    expect(body(doc, "b1").failed).toEqual([["sh", "Shell needs a solid. Thicken this surface instead."]]);
  });
});

describe("Revolve as a surface (#870)", () => {
  const revolved = (angle: number) =>
    addRevolve(sketched("XZ"), { sketch: "s1", seeds: [[10, 15]], axis: { kind: "y" }, angle, operation: "new", surface: true }, "r1", "b1");
  it("leaves the flat ends off a part turn", () => {
    const s = body(revolved(90), "b1");
    expect(s.failed).toEqual([]);
    expect(s.measure).toMatchObject({ solids: 0, faces: 4 });
    // A quarter of: the inner and outer walls and the two rings.
    expect(s.measure!.area).toBeCloseTo((2 * Math.PI * (5 + 15) * 30 + 2 * Math.PI * (15 ** 2 - 5 ** 2)) / 4, 2);
  });
  it("makes a full turn a closed surface, not a solid", () => {
    const s = body(revolved(360), "b1");
    expect(s.failed).toEqual([]);
    expect(s.measure).toMatchObject({ solids: 0, faces: 4, volume: 0 });
    expect(s.open).toBe(true);
  });
});
