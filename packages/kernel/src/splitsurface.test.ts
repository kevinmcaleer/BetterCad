import { beforeAll, describe, expect, it } from "vitest";
import { addPart, addSplit, addSurface, build, changeParts, featureSummary, newDoc, updateSplit, type ModelDoc } from "./document";
import { loadOCCT, type OC } from "./occt/oc";
import { ModelBuilder } from "./occt/model";
import { loadBcad, saveBcad } from "./bcad";

let oc: OC;
beforeAll(async () => {
  oc = await loadOCCT();
}, 60_000);

/**
 * A 20 × 10 × 5 plate with its top copied as the surface "lid", and a bar standing through the middle of it, `deep` mm
 * from front to back. The bar's +X side, 2 mm from the plate's middle, is copied as the surface "wall".
 */
function scene(deep = 30): ModelDoc {
  let doc = changeParts(addPart(newDoc(), "box", "plate"), ["plate"], "size", { x: 20, y: 10, z: 5 });
  doc = addSurface(doc, { part: "plate", refs: [5], distance: 0 }, "s1", "lid");
  doc = changeParts(addPart(doc, "box", "bar"), ["bar"], "size", { x: 4, y: deep, z: 30 });
  doc = changeParts(doc, ["bar"], "position", { ...build(doc).parts.find((p) => p.id === "plate")!.position, z: -10 });
  return addSurface(doc, { part: "bar", refs: [1], distance: 0 }, "s2", "wall");
}
const made = (doc: ModelDoc) => {
  const r = new ModelBuilder(oc).build(doc);
  return { failed: r.failed, of: (id: string) => r.bodies.find((x) => x.id === id)?.measure };
};

describe("Split body with a surface (#882)", () => {
  it("splits a solid along a surface into two bodies and leaves the surface alone", () => {
    const doc = addSplit(scene(), { part: "plate", plane: "YZ", offset: 0, tool: "wall", keep: "both" }, "sp", "front");
    expect(build(doc).parts.map((p) => p.id)).toEqual(["plate", "front", "lid", "bar", "wall"]);
    const m = made(doc);
    expect(m.failed).toEqual([]);
    expect(m.of("plate")!.volume).toBeCloseTo(12 * 10 * 5, 3);
    expect(m.of("front")!.volume).toBeCloseTo(8 * 10 * 5, 3);
    expect(m.of("wall")!.area).toBeCloseTo(900, 3);
    expect(featureSummary(doc, doc.features.at(-1)!)).toBe("Box 1 along Surface 2, both halves kept");
    const again = loadBcad(saveBcad(doc));
    expect("doc" in again && made(again.doc).of("front")!.volume).toBeCloseTo(400, 3);
  });
  it("keeps one side only when asked", () => {
    const doc = addSplit(scene(), { part: "plate", plane: "YZ", offset: 0, tool: "wall", keep: "front" }, "sp", "front");
    expect(build(doc).parts.some((p) => p.id === "front")).toBe(false);
    expect(made(doc).of("plate")!.volume).toBeCloseTo(400, 3);
  });
  it("asks for Extend when the surface stops short, and reaches through with it", () => {
    let doc = addSplit(scene(4), { part: "plate", plane: "YZ", offset: 0, tool: "wall", keep: "back" }, "sp", "front");
    expect(made(doc).failed).toEqual([["sp", "The surface doesn't cut right through this body. Tick Extend the surface, or make it bigger."]]);
    doc = updateSplit(doc, "sp", { extend: true });
    const m = made(doc);
    expect(m.failed).toEqual([]);
    expect(m.of("plate")!.volume).toBeCloseTo(600, 3);
  });
  it("splits a surface along a surface, and along a plane", () => {
    let doc = addSplit(scene(), { part: "lid", plane: "YZ", offset: 0, tool: "wall", keep: "both" }, "sp", "front");
    let m = made(doc);
    expect(m.failed).toEqual([]);
    expect(m.of("lid")).toMatchObject({ solids: 0 });
    expect(m.of("lid")!.area).toBeCloseTo(120, 4);
    expect(m.of("front")!.area).toBeCloseTo(80, 4);
    const x = build(scene()).parts.find((p) => p.id === "plate")!.position.x;
    doc = addSplit(scene(), { part: "lid", plane: "YZ", offset: x - 5, keep: "both" }, "sp", "front");
    m = made(doc);
    expect(m.failed).toEqual([]);
    expect(m.of("lid")!.area).toBeCloseTo(50, 4);
    expect(m.of("front")!.area).toBeCloseTo(150, 4);
  });
  it("marks the step when the surface is deleted", () => {
    const doc = addSplit(scene(), { part: "plate", plane: "YZ", offset: 0, tool: "gone", keep: "both" }, "sp", "front");
    expect(build(doc).failed.get("sp")).toBe("The surface it splits along is gone");
  });
});
