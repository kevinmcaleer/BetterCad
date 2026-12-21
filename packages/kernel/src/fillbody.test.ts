import { beforeAll, describe, expect, it } from "vitest";
import { addPart, addSurface, build, changeParts, featureSummary, newDoc, removeFeature, updateSurface, type ModelDoc } from "./document";
import { loadOCCT, type OC } from "./occt/oc";
import { ModelBuilder } from "./occt/model";
import { loadBcad, saveBcad } from "./bcad";

let oc: OC;
beforeAll(async () => {
  oc = await loadOCCT();
}, 60_000);

/**
 * A 20 × 20 × 10 tray: a box with its top taken off as the surface "top", which leaves the tray open. Three flat
 * surfaces, 30 × 30, copied off a plate and stood at 4 mm, 10 mm and 14 mm above the tray's floor: "mid", "lid", "over".
 */
function scene(): ModelDoc {
  let doc = changeParts(addPart(newDoc(), "box", "tray"), ["tray"], "size", { x: 20, y: 20, z: 10 });
  doc = addSurface(doc, { part: "tray", refs: [5], distance: 0, how: "unstitch" }, "u", "top");
  const at = build(doc).parts.find((p) => p.id === "tray")!.position;
  doc = changeParts(addPart(doc, "box", "plate"), ["plate"], "size", { x: 30, y: 30, z: 1 });
  doc = changeParts(doc, ["plate"], "position", { ...at, z: at.z + 50 });
  for (const [id, z] of [
    ["mid", 4],
    ["lid", 10],
    ["over", 14],
  ] as const) {
    doc = addSurface(doc, { part: "plate", refs: [4], distance: 0 }, `s-${id}`, id);
    doc = changeParts(doc, [id], "position", { ...at, z: at.z + z });
  }
  return doc;
}
const made = (doc: ModelDoc) => {
  const r = new ModelBuilder(oc).build(doc);
  return { failed: r.failed, of: (id: string) => r.bodies.find((x) => x.id === id), z: build(doc).parts.find((p) => p.id === "tray")!.position.z };
};
const fill = (doc: ModelDoc, walls: string[], drop: [number, number, number][] = []) =>
  addSurface(doc, { part: "tray", refs: [], distance: 0, how: "fill", walls, drop }, "bf", "fill");

describe("Boundary fill (#875)", () => {
  it("makes a solid of the space an open tray and a lid close off, and leaves both alone", () => {
    const doc = fill(scene(), ["lid"]);
    expect(doc.features.at(-1)!.name).toBe("Boundary fill 1");
    expect(build(doc).parts.find((p) => p.id === "fill")!.name).toBe("Fill 1");
    const m = made(doc);
    expect(m.failed).toEqual([]);
    expect(m.of("fill")!.measure).toMatchObject({ solids: 1 });
    expect(m.of("fill")!.measure.volume).toBeCloseTo(4000, 2);
    expect(m.of("fill")!.mesh.open).toBeFalsy();
    expect(m.of("tray")!.measure).toMatchObject({ solids: 0 });
    expect(m.of("lid")!.measure.area).toBeCloseTo(900, 3);
    expect(featureSummary(doc, doc.features.at(-1)!)).toBe("Between 2 parts");
  });
  it("fills each space when a surface divides it, and leaves empty the ones picked", () => {
    let doc = fill(scene(), ["lid", "mid"]);
    let m = made(doc);
    expect(m.of("fill")!.measure).toMatchObject({ solids: 2 });
    expect(m.of("fill")!.measure.volume).toBeCloseTo(4000, 2);
    const at = build(doc).parts.find((p) => p.id === "tray")!.position;
    doc = updateSurface(doc, "bf", { drop: [[at.x, at.y, at.z + 2]] });
    m = made(doc);
    expect(m.failed).toEqual([]);
    expect(m.of("fill")!.measure).toMatchObject({ solids: 1 });
    expect(m.of("fill")!.measure.volume).toBeCloseTo(2400, 2);
    expect(featureSummary(doc, doc.features.at(-1)!)).toBe("Between 3 parts, 1 space left empty");
    const again = loadBcad(saveBcad(doc));
    expect("doc" in again && made(again.doc).of("fill")!.measure.volume).toBeCloseTo(2400, 2);
  });
  it("marks the step when the walls don't close a space, or one is deleted", () => {
    const open = made(fill(scene(), ["over"]));
    expect(open.failed).toEqual([["bf", "These don't close off a space. Extend or move them until they meet all the way round."]]);
    const doc = removeFeature(fill(scene(), ["lid"]), "s-lid");
    expect(build(doc).failed.get("bf")).toBe("A body it fills between is gone");
  });
});
