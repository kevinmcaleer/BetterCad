import { beforeAll, describe, expect, it } from "vitest";
import { addFinish, addPart, build, changeParts, featureSummary, newDoc, updateFinish, type ModelDoc } from "./document";
import { loadOCCT, type OC } from "./occt/oc";
import { ModelBuilder } from "./occt/model";
import { loadBcad, saveBcad } from "./bcad";

let oc: OC;
beforeAll(async () => {
  oc = await loadOCCT();
}, 60_000);

/** A 20 mm box with one edge rounded 3 mm: seven faces, the round one among them. */
function scene(): ModelDoc {
  const doc = changeParts(addPart(newDoc(), "box", "b"), ["b"], "size", { x: 20, y: 20, z: 20 });
  return addFinish(doc, { type: "fillet", part: "b", refs: [0], size: 3 }, "fl");
}
const made = (doc: ModelDoc) => {
  const r = new ModelBuilder(oc).build(doc);
  const b = r.bodies.find((x) => x.id === "b");
  return { failed: r.failed, measure: b?.measure, open: b?.mesh.open };
};
/** The number of the fillet's face: the one whose deletion puts the box back to 8,000 mm³. */
function round(): number {
  for (let i = 0; i < 7; i++) {
    const m = made(addFinish(scene(), { type: "deleteFace", part: "b", refs: [i], size: 0 }, "df"));
    if (!m.failed.length && Math.abs(m.measure!.volume - 8000) < 0.01) return i;
  }
  return -1;
}

describe("Delete face (#884)", () => {
  it("takes a fillet's face off and heals the corner", () => {
    expect(made(scene()).measure).toMatchObject({ faces: 7 });
    const i = round();
    expect(i).toBeGreaterThanOrEqual(0);
    const doc = addFinish(scene(), { type: "deleteFace", part: "b", refs: [i], size: 0 }, "df");
    expect(doc.features.at(-1)!.name).toBe("Delete face 1");
    const m = made(doc);
    expect(m.failed).toEqual([]);
    expect(m.measure).toMatchObject({ solids: 1, faces: 6 });
    expect(m.open).toBeFalsy();
    expect(featureSummary(doc, doc.features.at(-1)!)).toBe("1 face off Box 1, healed");
    const again = loadBcad(saveBcad(doc));
    expect("doc" in again && made(again.doc).measure!.volume).toBeCloseTo(8000, 3);
  });
  it("leaves the body open when asked, which makes it a surface", () => {
    const i = round();
    let doc = addFinish(scene(), { type: "deleteFace", part: "b", refs: [i], size: 0, open: true }, "df");
    const m = made(doc);
    expect(m.failed).toEqual([]);
    expect(m.measure).toMatchObject({ solids: 0, faces: 6, volume: 0 });
    expect(m.open).toBe(true);
    expect(featureSummary(doc, doc.features.at(-1)!)).toBe("1 face off Box 1, left open");
    doc = updateFinish(doc, "df", { open: undefined });
    expect(made(doc).measure).toMatchObject({ solids: 1 });
  });
  it("marks the step when the faces beside can't close the gap, or none is picked", () => {
    const flat = [0, 1, 2, 3, 4, 5, 6].find((i) => i !== round())!;
    const m = made(addFinish(scene(), { type: "deleteFace", part: "b", refs: [flat], size: 0 }, "df"));
    expect(m.failed).toEqual([["df", "The faces round these can't close the gap. Delete more of the feature's faces, or choose Fill or Open."]]);
    expect(build(addFinish(scene(), { type: "deleteFace", part: "b", refs: [], size: 0 }, "df")).failed.get("df")).toBe("Pick the faces to delete");
  });

  it("erases faces and fills the gap flat, where healing can't (#891)", () => {
    const oneBox = changeParts(addPart(newDoc(), "box", "b"), ["b"], "size", { x: 20, y: 20, z: 20 });
    const top = [0, 1, 2, 3, 4, 5].find((i) => {
      const m = made(addFinish(oneBox, { type: "deleteFace", part: "b", refs: [i], size: 0, fill: true }, "ef"));
      return !m.failed.length;
    })!;
    const doc = addFinish(oneBox, { type: "deleteFace", part: "b", refs: [top], size: 0, fill: true }, "ef");
    const m = made(doc);
    expect(m.failed).toEqual([]);
    expect(m.open).toBeFalsy();
    expect(m.measure).toMatchObject({ solids: 1, faces: 6 });
    expect(m.measure!.volume).toBeCloseTo(8000, 3);
    expect(featureSummary(doc, doc.features.at(-1)!)).toBe("1 face off Box 1, filled");
    const back = loadBcad(saveBcad(doc));
    expect("doc" in back && back.doc.features.at(-1)).toMatchObject({ type: "deleteFace", fill: true });
  });
  it("fills only the gap it made, and leaves a hole that was there", () => {
    let doc = changeParts(addPart(newDoc(), "box", "b"), ["b"], "size", { x: 20, y: 20, z: 20 });
    doc = addFinish(doc, { type: "deleteFace", part: "b", refs: [0], size: 0, open: true }, "off");
    // Each face of the open box erased and filled in turn. The floor's gap touches no other, so the lid stays off:
    // open, five faces. A wall's gap runs into the missing lid, and the two are filled as one.
    const far = [0, 1, 2, 3, 4].map((i) => made(addFinish(doc, { type: "deleteFace", part: "b", refs: [i], size: 0, fill: true }, "ef")));
    const kept = far.filter((m) => !m.failed.length && m.open && m.measure!.faces === 5);
    expect(kept.length).toBeGreaterThanOrEqual(1);
  });
  it("refuses to erase every face", () => {
    const doc = changeParts(addPart(newDoc(), "box", "b"), ["b"], "size", { x: 20, y: 20, z: 20 });
    const m = made(addFinish(doc, { type: "deleteFace", part: "b", refs: [0, 1, 2, 3, 4, 5], size: 0, fill: true }, "ef"));
    expect(new Map(m.failed).get("ef")).toMatch(/every face/);
  });
});
