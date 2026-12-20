import { beforeAll, describe, expect, it } from "vitest";
import { addFinish, addPart, addSurface, addTrim, build, changeParts, featureSummary, newDoc, updateTrim, type ModelDoc } from "./document";
import { loadOCCT, type OC } from "./occt/oc";
import { ModelBuilder } from "./occt/model";
import { meshBounds } from "./mesh";
import { loadBcad, saveBcad } from "./bcad";

let oc: OC;
beforeAll(async () => {
  oc = await loadOCCT();
}, 60_000);

/** A 20 × 10 × 5 plate, its top copied as the surface "lid", and a 4 mm bar standing through the middle of it. */
function scene(): ModelDoc {
  let doc = changeParts(addPart(newDoc(), "box", "plate"), ["plate"], "size", { x: 20, y: 10, z: 5 });
  doc = addSurface(doc, { part: "plate", refs: [5], distance: 0 }, "s1", "lid");
  doc = changeParts(addPart(doc, "box", "bar"), ["bar"], "size", { x: 4, y: 30, z: 30 });
  return changeParts(doc, ["bar"], "position", { ...build(doc).parts.find((p) => p.id === "plate")!.position, z: -10 });
}
const body = (doc: ModelDoc, id: string) => {
  const r = new ModelBuilder(oc).build(doc);
  const b = r.bodies.find((x) => x.id === id);
  return { failed: r.failed, measure: b?.measure, open: b?.mesh.open, box: b ? meshBounds(b.mesh) : undefined };
};
/** A point on the lid, x mm from its middle, in the lid's own coordinates. */
const on = (doc: ModelDoc, x: number): [number, number, number] => {
  const lid = body(doc, "lid").box!;
  const plate = build(doc).parts.find((p) => p.id === "plate")!.position;
  return [(lid.min[0] + lid.max[0]) / 2 - plate.x + x, (lid.min[1] + lid.max[1]) / 2 - plate.y, lid.max[2] - plate.z];
};

describe("Trim (#877)", () => {
  it("splits the surface along the bar and keeps every piece until one is picked", () => {
    const doc = addTrim(scene(), "lid", "bar", [], "t1");
    expect(doc.features.at(-1)!.name).toBe("Trim 1");
    expect(build(doc).parts.map((p) => p.id)).toEqual(["plate", "lid", "bar"]);
    const lid = body(doc, "lid");
    expect(lid.failed).toEqual([]);
    expect(lid.measure).toMatchObject({ solids: 0, faces: 3, volume: 0 });
    expect(lid.measure!.area).toBeCloseTo(200, 5);
    expect(lid.open).toBe(true);
  });
  it("takes the picked pieces away and leaves the cutting body alone", () => {
    const base = scene();
    let doc = addTrim(base, "lid", "bar", [on(base, 7)], "t1");
    expect(body(doc, "lid").measure!.area).toBeCloseTo(120, 5);
    expect(body(doc, "bar").measure!.volume).toBeCloseTo(4 * 30 * 30, 3);
    expect(featureSummary(doc, doc.features.at(-1)!)).toBe("Surface 1 along Box 2, 1 piece removed");
    doc = updateTrim(doc, "t1", [on(base, 7), on(base, -7)]);
    expect(body(doc, "lid").measure).toMatchObject({ faces: 1 });
    expect(body(doc, "lid").measure!.area).toBeCloseTo(40, 5);
    const again = loadBcad(saveBcad(doc));
    expect("doc" in again && body(again.doc, "lid").measure!.area).toBeCloseTo(40, 5);
  });
  it("marks the step when the bar misses the surface", () => {
    const doc = addTrim(changeParts(scene(), ["bar"], "position", { x: 500 }), "lid", "bar", [], "t1");
    expect(body(doc, "lid").failed).toEqual([["t1", "The cutting body doesn't cut this surface in two. Move it so it crosses the surface from edge to edge."]]);
  });
  it("turns a solid away", () => {
    const doc = addTrim(scene(), "plate", "bar", [], "t1");
    expect(body(doc, "plate").failed).toEqual([["t1", "Trim cuts surfaces. To cut a solid, use Combine or Split body."]]);
  });
});

describe("Extend (#879)", () => {
  it("carries the surface on past an edge, each way it can leave", () => {
    for (const how of ["natural", "tangent", "perpendicular"] as const) {
      const doc = addFinish(scene(), { type: "extend", part: "lid", refs: [0], size: 5, how }, "e1");
      expect(doc.features.at(-1)!.name).toBe("Extend 1");
      const lid = body(doc, "lid");
      expect(lid.failed).toEqual([]);
      expect(lid.measure).toMatchObject({ solids: 0, faces: 2 });
      expect([250, 300]).toContain(Math.round(lid.measure!.area));
      expect(lid.box!.max[2] - lid.box!.min[2]).toBeCloseTo(how === "perpendicular" ? 5 : 0, 5);
    }
  });
  it("says what it did on its tile, and what is wrong when it can't", () => {
    let doc = addFinish(scene(), { type: "extend", part: "lid", refs: [0, 1], size: 5, how: "tangent" }, "e1");
    expect(featureSummary(doc, doc.features.at(-1)!)).toBe("5 mm at a tangent, 2 edges of Surface 1");
    doc = addFinish(scene(), { type: "extend", part: "lid", refs: [0], size: 0 }, "e1");
    expect(body(doc, "lid").failed).toEqual([["e1", "Give it a distance above 0 mm"]]);
    doc = addFinish(scene(), { type: "extend", part: "plate", refs: [0], size: 5 }, "e1");
    expect(body(doc, "plate").failed).toEqual([["e1", "Extend grows surfaces. To grow a solid, use Push/Pull."]]);
  });
});

describe("Untrim (#878) and Merge faces (#881)", () => {
  it("merges the faces a trim left on one plane, as a step", () => {
    const cut = addTrim(scene(), "lid", "bar", [], "t1");
    const doc = addFinish(cut, { type: "mergeFaces", part: "lid", refs: [], size: 0 }, "m1");
    expect(doc.features.at(-1)!.name).toBe("Merge faces 1");
    expect(featureSummary(doc, doc.features.at(-1)!)).toBe("Faces of Surface 1 on the same surface");
    const lid = body(doc, "lid");
    expect(lid.failed).toEqual([]);
    expect(lid.measure).toMatchObject({ solids: 0, faces: 1 });
    expect(lid.measure!.area).toBeCloseTo(200, 5);
    // A solid with nothing to merge says so.
    const none = addFinish(scene(), { type: "mergeFaces", part: "plate", refs: [], size: 0 }, "m1");
    expect(body(none, "plate").failed).toEqual([["m1", "No two faces of this body lie on the same surface, so there is nothing to merge."]]);
  });
  it("takes the hole a trim made out of the surface again", () => {
    // A 4 mm round bar through the lid leaves a hole; its edge is the lid's fifth.
    let doc = changeParts(addPart(scene(), "cylinder", "pin"), ["pin"], "size", { x: 4, y: 4, z: 30 });
    doc = changeParts(doc, ["pin"], "position", { ...build(doc).parts.find((p) => p.id === "plate")!.position, z: -10 });
    const base = doc;
    doc = addTrim(doc, "lid", "pin", [on(base, 0)], "t1");
    expect(body(doc, "lid").measure!.area).toBeCloseTo(200 - Math.PI * 4, 3);
    doc = addFinish(doc, { type: "untrim", part: "lid", refs: [4], size: 0 }, "u1");
    expect(featureSummary(doc, doc.features.at(-1)!)).toBe("1 hole out of Surface 1");
    const lid = body(doc, "lid");
    expect(lid.failed).toEqual([]);
    expect(lid.measure!.area).toBeCloseTo(200, 5);
    expect(body(addFinish(base, { type: "untrim", part: "lid", refs: [0], size: 0 }, "u1"), "lid").failed).toEqual([
      ["u1", "That edge is the outside of its face, not a hole in it. Use Extend to move an outside edge."],
    ]);
  });
});

describe("Ruled surface (#872) and Fillet on a surface (#883)", () => {
  it("rules a strip up from an edge of the plate, as a body of its own", () => {
    const doc = addSurface(scene(), { part: "plate", refs: [0], distance: 4, how: "ruled", rule: "normal" }, "r1", "flange");
    expect(doc.features.at(-1)!.name).toBe("Ruled surface 1");
    expect(featureSummary(doc, doc.features.at(-1)!)).toBe("4 mm square to the face, 1 edge of Box 1");
    const f = body(doc, "flange");
    expect(f.failed).toEqual([]);
    expect(f.open).toBe(true);
    expect(f.measure).toMatchObject({ solids: 0, faces: 1 });
    // The plate's edges are 20, 10 or 5 mm long.
    expect([80, 40, 20]).toContain(Math.round(f.measure!.area));
    const leaning = addSurface(scene(), { part: "plate", refs: [0], distance: 4, how: "ruled", rule: "tangent", angle: 15 }, "r1", "flange");
    expect(featureSummary(leaning, leaning.features.at(-1)!)).toBe("4 mm along the face, leaning 15°, 1 edge of Box 1");
    expect(body(leaning, "flange").failed).toEqual([]);
    const none = addSurface(scene(), { part: "plate", refs: [0], distance: 0, how: "ruled" }, "r1", "flange");
    expect(body(none, "flange").failed).toEqual([["r1", "A ruled surface needs a distance. A minus distance goes the other way."]]);
  });
  it("rounds an edge two faces of a surface share, and turns an open edge away", () => {
    // The plate with its top off: 5 faces, 4 open edges round the top and 8 shared ones.
    const open = addSurface(scene(), { part: "plate", refs: [5], distance: 0, how: "unstitch" }, "u1", "top");
    const tries = Array.from({ length: 12 }, (_x, i) => body(addFinish(open, { type: "fillet", part: "plate", refs: [i], size: 1 }, "f1"), "plate"));
    const ok = tries.filter((t) => !t.failed.length);
    const refused = tries.filter((t) => t.failed.length);
    expect(ok).toHaveLength(8);
    expect(ok[0]!.measure).toMatchObject({ solids: 0, faces: 6 });
    expect(ok[0]!.open).toBe(true);
    expect(refused).toHaveLength(4);
    expect(refused[0]!.failed).toEqual([["f1", "That edge is open: the surface stops there. Fillet needs an edge where two faces meet."]]);
  });
});
