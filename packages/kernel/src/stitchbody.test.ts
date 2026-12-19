import { beforeAll, describe, expect, it } from "vitest";
import { addFinish, addPart, addStitch, addSurface, build, changeParts, featureSummary, newDoc, type ModelDoc } from "./document";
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
const built = (doc: ModelDoc) => new ModelBuilder(oc).build(doc);
const body = (doc: ModelDoc, id: string) => {
  const r = built(doc);
  const b = r.bodies.find((x) => x.id === id);
  return { failed: r.failed, measure: b?.measure, open: b?.mesh.open, mesh: b?.mesh };
};
/** The plate with its top taken off as "lid". */
const unstitched = () => addSurface(plate(), { part: "plate", refs: [5], distance: 0, how: "unstitch" }, "u1", "lid");

describe("Unstitch (#880)", () => {
  it("takes faces off a body as a surface and leaves the body open", () => {
    const doc = unstitched();
    expect(build(doc).parts.map((p) => p.id)).toEqual(["plate", "lid"]);
    expect(doc.features.at(-1)!.name).toBe("Unstitch 1");
    const lid = body(doc, "lid");
    expect(lid.failed).toEqual([]);
    expect(lid.measure).toMatchObject({ solids: 0, faces: 1 });
    expect(lid.measure!.area).toBeCloseTo(200, 5);
    const rest = body(doc, "plate");
    expect(rest.measure).toMatchObject({ solids: 0, faces: 5, volume: 0 });
    expect(rest.open).toBe(true);
    expect(featureSummary(doc, doc.features.at(-1)!)).toBe("1 face off Box 1");
  });
  it("turns solid steps away from the opened body, pointing at Thicken", () => {
    const doc = addFinish(unstitched(), { type: "shell", part: "plate", refs: [], size: 1 }, "sh");
    expect(body(doc, "plate").failed).toEqual([["sh", "Shell needs a solid. Thicken this surface instead."]]);
  });
});

describe("Stitch (#880)", () => {
  it("joins the lid back on and makes the body solid again", () => {
    const doc = addStitch(unstitched(), "plate", ["lid"], 0.01, "st");
    expect(doc.features.at(-1)!.name).toBe("Stitch 1");
    expect(build(doc).parts.map((p) => p.id)).toEqual(["plate"]);
    const b = body(doc, "plate");
    expect(b.failed).toEqual([]);
    expect(b.measure).toMatchObject({ solids: 1, faces: 6 });
    expect(b.measure!.volume).toBeCloseTo(1000, 4);
    expect(b.open).toBeUndefined();
    expect(featureSummary(doc, doc.features.at(-1)!)).toBe("Box 1 and 1 surface, within 0.01 mm");
    // Solid again, so solid steps work.
    expect(body(addFinish(doc, { type: "shell", part: "plate", refs: [], size: 1 }, "sh"), "plate").failed).toEqual([]);
  });
  it("says so when the surfaces don't meet", () => {
    let doc = addSurface(plate(), { part: "plate", refs: [5], distance: 3 }, "s1", "high");
    doc = addSurface(doc, { part: "plate", refs: [4], distance: 0 }, "s2", "low");
    doc = addStitch(doc, "low", ["high"], 0.01, "st");
    expect(built(doc).failed).toEqual([["st", "These surfaces don't meet within 0.01 mm. Move them together, or raise the tolerance."]]);
  });
  it("survives a save and open", () => {
    const doc = addStitch(unstitched(), "plate", ["lid"], 0.05, "st");
    const file = loadBcad(saveBcad(doc));
    if (!("doc" in file)) throw new Error("the file did not open");
    expect(file.doc.features).toEqual(doc.features);
  });
});

describe("Patch (#871)", () => {
  /** An edge of the opened plate that only one face uses: the rim of the opening. */
  const rimEdge = (doc: ModelDoc) => {
    const m = body(doc, "plate").mesh!;
    const uses = new Map<number, number>();
    for (const e of m.faceEdgeList ?? []) uses.set(e, (uses.get(e) ?? 0) + 1);
    return [...uses].find(([, n]) => n === 1)![0];
  };
  it("fills the opening from one of its edges, and stitches into a solid", () => {
    let doc = unstitched();
    doc = addSurface(doc, { part: "plate", refs: [rimEdge(doc)], distance: 0, how: "patch" }, "p1", "cap");
    expect(doc.features.at(-1)!.name).toBe("Patch 1");
    const cap = body(doc, "cap");
    expect(cap.failed).toEqual([]);
    expect(cap.measure).toMatchObject({ solids: 0, faces: 1 });
    expect(cap.measure!.area).toBeCloseTo(200, 4);
    expect(featureSummary(doc, doc.features.at(-1)!)).toBe("A loop of Box 1");
    doc = addStitch(doc, "plate", ["cap"], 0.01, "st");
    expect(body(doc, "plate").measure).toMatchObject({ solids: 1, faces: 6 });
  });
  it("says where the gap is when the edges don't close", () => {
    const doc = addSurface(plate(), { part: "plate", refs: [0, 1], distance: 0, how: "patch" }, "p1", "cap");
    expect(built(doc).failed[0]![1]).toMatch(/don't make a closed loop\. There is a gap at/);
  });
});
