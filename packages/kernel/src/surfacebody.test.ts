import { beforeAll, describe, expect, it } from "vitest";
import { addFinish, addPart, addSurface, build, changeParts, dependsOn, featureSummary, newDoc, updateFinish, updateSurface, type ModelDoc } from "./document";
import { loadOCCT, type OC } from "./occt/oc";
import { ModelBuilder } from "./occt/model";
import { loadBcad, saveBcad } from "./bcad";

let oc: OC;
beforeAll(async () => {
  oc = await loadOCCT();
}, 60_000);

/** A 20 × 10 × 5 plate. Its faces: 0 and 1 the X ends, 2 and 3 the Y sides, 4 the bottom, 5 the top. */
function plate(): ModelDoc {
  return changeParts(addPart(newDoc(), "box", "plate"), ["plate"], "size", { x: 20, y: 10, z: 5 });
}
const body = (doc: ModelDoc, id: string) => {
  const r = new ModelBuilder(oc).build(doc);
  const b = r.bodies.find((x) => x.id === id);
  return { failed: r.failed, measure: b?.measure, open: b?.mesh.open };
};

describe("surface bodies (#853) and Offset surface (#873)", () => {
  it("copies a face as a new surface body and leaves the source alone", () => {
    const doc = addSurface(plate(), { part: "plate", refs: [5], distance: 0 }, "s1", "sheet");
    const parts = build(doc).parts;
    expect(parts.map((p) => p.id)).toEqual(["plate", "sheet"]);
    expect(parts[1]).toMatchObject({ name: "Surface 1", kind: "solid", sheet: { refs: [5], offset: 0 } });
    const s = body(doc, "sheet");
    expect(s.failed).toEqual([]);
    expect(s.measure).toMatchObject({ solids: 0, faces: 1 });
    expect(s.measure!.area).toBeCloseTo(200, 5);
    // The view draws both sides of a body marked open, and a surface holds no volume.
    expect(s.open).toBe(true);
    expect(s.measure!.volume).toBe(0);
    expect(body(doc, "plate").open).toBeUndefined();
    expect(body(doc, "plate").measure!.volume).toBeCloseTo(1000, 5);
    expect(featureSummary(doc, doc.features.at(-1)!)).toBe("Copy of 1 face of Box 1");
  });
  it("offsets the faces and follows the source when it changes", () => {
    let doc = addSurface(plate(), { part: "plate", refs: [5], distance: 2 }, "s1", "sheet");
    expect(body(doc, "sheet").measure!.bbox.min[2]).toBeCloseTo(7, 5);
    expect(featureSummary(doc, doc.features.at(-1)!)).toBe("1 face of Box 1, out 2 mm");
    doc = updateSurface(doc, "s1", { distance: -1 });
    expect(body(doc, "sheet").measure!.bbox.min[2]).toBeCloseTo(4, 5);
    // The plate made thicker before the surface was taken: the surface is on its new top.
    const taller = { ...doc, features: doc.features.map((f) => (f.type === "resize" ? { ...f, size: { ...f.size, z: 8 } } : f)) };
    expect(body(taller, "sheet").measure!.bbox.min[2]).toBeCloseTo(7, 5);
  });
  it("stays where it was made when the source moves later, and moves on its own", () => {
    let doc = addSurface(plate(), { part: "plate", refs: [5], distance: 0 }, "s1", "sheet");
    doc = changeParts(doc, ["plate"], "position", { x: 100 });
    expect(body(doc, "sheet").measure!.bbox.min[0]).toBeCloseTo(-10, 5);
    doc = changeParts(doc, ["sheet"], "position", { z: 10 });
    expect(body(doc, "sheet").measure!.bbox.min[2]).toBeCloseTo(15, 5);
  });
  it("needs the step that made its body, and the steps that changed it", () => {
    const doc = addSurface(plate(), { part: "plate", refs: [5], distance: 0 }, "s1", "sheet");
    expect(dependsOn(doc, "s1")).toEqual(
      doc.features
        .slice(0, -1)
        .filter((f) => f.type !== "move")
        .map((f) => f.id),
    );
  });
  it("says what is wrong when its body is gone or nothing is picked", () => {
    expect(build(addSurface(plate(), { part: "nope", refs: [5], distance: 0 }, "s1")).failed.get("s1")).toBe("The body its faces are on is gone");
    expect(build(addSurface(plate(), { part: "plate", refs: [], distance: 0 }, "s1")).failed.get("s1")).toBe("Pick the faces to make a surface from");
    const gone = addSurface(plate(), { part: "plate", refs: [42], distance: 0 }, "s1", "sheet");
    // A surface that can't be built marks its own step.
    expect(body(gone, "sheet").failed).toEqual([["s1", "A face picked for the surface is not there any more. Pick it again."]]);
  });
});

describe("Thicken (#874)", () => {
  const sheet = (refs: number[]) => addSurface(plate(), { part: "plate", refs, distance: 0 }, "s1", "sheet");
  it("makes a surface a solid", () => {
    const doc = addFinish(sheet([5]), { type: "thicken", part: "sheet", refs: [], size: 2, side: "out" }, "t1");
    const s = body(doc, "sheet");
    expect(s.failed).toEqual([]);
    expect(s.measure).toMatchObject({ solids: 1, faces: 6 });
    expect(s.measure!.volume).toBeCloseTo(400, 4);
    expect(featureSummary(doc, doc.features.at(-1)!)).toBe("2 mm outwards, Surface 1");
  });
  it("goes in, or both ways", () => {
    let doc = addFinish(sheet([5]), { type: "thicken", part: "sheet", refs: [], size: 2, side: "in" }, "t1");
    expect(body(doc, "sheet").measure!.bbox.min[2]).toBeCloseTo(3, 4);
    doc = updateFinish(doc, "t1", { side: "both" });
    const m = body(doc, "sheet").measure!;
    expect([m.bbox.min[2], m.bbox.max[2]].map((v) => Math.round(v * 1e3) / 1e3)).toEqual([4, 6]);
  });
  it("mitres the corners of a creased surface", () => {
    const doc = addFinish(sheet([0, 2, 4]), { type: "thicken", part: "sheet", refs: [], size: 2, side: "out" }, "t1");
    expect(body(doc, "sheet").measure!.volume).toBeCloseTo(22 * 12 * 7 - 1000, 3);
  });
  it("lets solid steps follow, and refuses them before", () => {
    const thick = addFinish(sheet([5]), { type: "thicken", part: "sheet", refs: [], size: 2, side: "out" }, "t1");
    const shelled = addFinish(thick, { type: "shell", part: "sheet", refs: [], size: 0.5 }, "sh");
    expect(body(shelled, "sheet").failed).toEqual([]);
    const early = addFinish(sheet([5]), { type: "shell", part: "sheet", refs: [], size: 0.5 }, "sh");
    expect(body(early, "sheet").failed).toEqual([["sh", "Shell needs a solid. Thicken this surface instead."]]);
  });
  it("refuses a body that is already solid, and a thickness of nothing", () => {
    const solid = addFinish(plate(), { type: "thicken", part: "plate", refs: [], size: 2 }, "t1");
    expect(body(solid, "plate").failed).toEqual([["t1", "Thicken works on a surface. This body is already solid."]]);
    expect(build(addFinish(sheet([5]), { type: "thicken", part: "sheet", refs: [], size: 0 }, "t1")).failed.get("t1")).toBe("Give it a thickness above 0 mm");
  });
  it("survives a save and open", () => {
    const doc = addFinish(sheet([0, 2, 4]), { type: "thicken", part: "sheet", refs: [], size: 2, side: "out" }, "t1");
    const file = loadBcad(saveBcad(doc));
    if (!("doc" in file)) throw new Error("the file did not open");
    const again = file.doc;
    expect(again.features).toEqual(doc.features);
    expect(body(again, "sheet").measure!.volume).toBeCloseTo(22 * 12 * 7 - 1000, 3);
  });
});
