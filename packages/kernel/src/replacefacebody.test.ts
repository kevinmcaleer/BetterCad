import { beforeAll, describe, expect, it } from "vitest";
import {
  addFinish,
  addPart,
  addSurface,
  build,
  changeParts,
  dependsOn,
  featureParts,
  featureSummary,
  newDoc,
  removeFeature,
  updateFinish,
  type ModelDoc,
} from "./document";
import { loadOCCT, type OC } from "./occt/oc";
import { ModelBuilder } from "./occt/model";
import { loadBcad, saveBcad } from "./bcad";

let oc: OC;
beforeAll(async () => {
  oc = await loadOCCT();
}, 60_000);

/** A 20 mm box "b", and a flat surface "lid", `size` mm square, copied off a plate and stood `z` mm above the box's floor. */
function scene(z: number, size = 30): ModelDoc {
  let doc = changeParts(addPart(newDoc(), "box", "b"), ["b"], "size", { x: 20, y: 20, z: 20 });
  const at = build(doc).parts.find((p) => p.id === "b")!.position;
  doc = changeParts(addPart(doc, "box", "plate"), ["plate"], "size", { x: size, y: size, z: 1 });
  doc = changeParts(doc, ["plate"], "position", { ...at, z: at.z + 80 });
  doc = addSurface(doc, { part: "plate", refs: [4], distance: 0 }, "s", "lid");
  return changeParts(doc, ["lid"], "position", { ...at, z: at.z + z });
}
const made = (doc: ModelDoc) => {
  const r = new ModelBuilder(oc).build(doc);
  return { failed: r.failed, of: (id: string) => r.bodies.find((x) => x.id === id) };
};
const replace = (doc: ModelDoc, more: { extend?: true } = {}) =>
  addFinish(doc, { type: "replaceFace", part: "b", refs: [5], size: 0, tool: "lid", ...more }, "rf");

describe("Replace face (#884)", () => {
  it("ends a box on a surface above it, and leaves the surface alone", () => {
    const doc = replace(scene(26));
    const f = doc.features.at(-1)!;
    expect(f.name).toBe("Replace face 1");
    const m = made(doc);
    expect(m.failed).toEqual([]);
    expect(m.of("b")!.measure).toMatchObject({ solids: 1, faces: 6 });
    expect(m.of("b")!.measure.volume).toBeCloseTo(20 * 20 * 26, 2);
    expect(m.of("lid")!.mesh.open).toBe(true);
    expect(featureSummary(doc, f)).toBe("1 face of Box 1 with Surface 1");
    expect(featureParts(f)).toEqual(["b"]);
    // The step needs the surface, so the surface's own step can't be moved after it.
    expect(dependsOn(doc, "rf")).toContain("s");
    const again = loadBcad(saveBcad(doc));
    expect("doc" in again && made(again.doc).of("b")!.measure.volume).toBeCloseTo(20 * 20 * 26, 2);
  });
  it("cuts the box back to a surface inside it", () => {
    expect(made(replace(scene(12))).of("b")!.measure.volume).toBeCloseTo(20 * 20 * 12, 2);
  });
  it("wants a surface that reaches across, and carries a small one on when told to", () => {
    let doc = replace(scene(26, 10));
    expect(made(doc).failed).toEqual([["rf", "The surface doesn't reach across the faces round these. Tick Extend the surface, or pick a bigger one."]]);
    doc = updateFinish(doc, "rf", { extend: true });
    const m = made(doc);
    expect(m.failed).toEqual([]);
    expect(m.of("b")!.measure.volume).toBeCloseTo(20 * 20 * 26, 2);
  });
  it("marks the step when its surface or its picks are missing", () => {
    expect(build(removeFeature(replace(scene(26)), "s")).failed.get("rf")).toBe("The surface that replaces the faces is gone");
    const none = addFinish(scene(26), { type: "replaceFace", part: "b", refs: [], size: 0, tool: "lid" }, "rf");
    expect(build(none).failed.get("rf")).toBe("Pick the faces to replace");
    const bare = addFinish(scene(26), { type: "replaceFace", part: "b", refs: [5], size: 0 }, "rf");
    expect(build(bare).failed.get("rf")).toBe("Pick the surface to put in the faces' place");
  });
});
