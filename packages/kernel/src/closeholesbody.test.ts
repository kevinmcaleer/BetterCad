import { beforeAll, describe, expect, it } from "vitest";
import { addFinish, addImport, addPart, addSurface, build, featureSummary, newDoc, type ModelDoc } from "./document";
import { loadOCCT, type OC } from "./occt/oc";
import { ModelBuilder } from "./occt/model";
import { writeStl } from "./export/mesh";
import { blobHash, toBase64 } from "./imports";
import { checkMesh } from "./check/mesh";

let oc: OC;
let m: ModelBuilder;
beforeAll(async () => {
  oc = await loadOCCT();
  m = new ModelBuilder(oc);
}, 60_000);

/** A 10 mm cube as loose triangles with two of them (one face) missing, imported as the STL body "c". */
function holed(): ModelDoc {
  const c = (i: number) => [i & 1 ? 10 : 0, i & 2 ? 10 : 0, i & 4 ? 10 : 0];
  const soup = [
    [4, 5, 7, 6],
    [0, 1, 5, 4],
    [2, 6, 7, 3],
    [0, 4, 6, 2],
    [1, 3, 7, 5],
  ].flatMap(([a, b, d, e]) => [a!, b!, d!, a!, d!, e!].flatMap(c));
  const u = new Uint8Array(writeStl("part", [{ name: "part", triangles: Float32Array.from(soup) }]));
  return addImport(
    newDoc("Imports"),
    { file: "part.stl", format: "stl", blob: blobHash(u), data: toBase64(u), bodies: [{ id: "c", name: "part" }], position: { x: 0, y: 0, z: 0 } },
    "imp",
  );
}

describe("Remove loose bits as a timeline step (#865)", () => {
  it("takes a speck off an imported mesh: the check listed it, and then finds a sound solid", () => {
    const c = (i: number) => [i & 1 ? 10 : 0, i & 2 ? 10 : 0, i & 4 ? 10 : 0];
    const cube = [
      [0, 2, 3, 1],
      [4, 5, 7, 6],
      [0, 1, 5, 4],
      [2, 6, 7, 3],
      [0, 4, 6, 2],
      [1, 3, 7, 5],
    ].flatMap(([a, b, d, e]) => [a!, b!, d!, a!, d!, e!].flatMap(c));
    const p = [
      [20, 0, 0],
      [20.1, 0, 0],
      [20, 0.1, 0],
      [20, 0, 0.1],
    ];
    const speck = [
      [0, 2, 1],
      [0, 1, 3],
      [1, 2, 3],
      [0, 3, 2],
    ].flatMap((t) => t.flatMap((i) => p[i]!));
    const u = new Uint8Array(writeStl("part", [{ name: "part", triangles: Float32Array.from([...cube, ...speck]) }]));
    const file = {
      file: "part.stl",
      format: "stl" as const,
      blob: blobHash(u),
      data: toBase64(u),
      bodies: [{ id: "c", name: "part" }],
      position: { x: 0, y: 0, z: 0 },
    };
    const before = addImport(newDoc("Imports"), file, "imp");
    expect(m.checkGeometry(before, undefined, "c", checkMesh).problems.map((x) => x.kind)).toEqual(["loose"]);
    const doc = addFinish(before, { type: "removeLoose", part: "c", refs: [], size: 0 }, "r1");
    expect(featureSummary(doc, doc.features.at(-1)!)).toBe("Small separate pieces of 1 part");
    const after = m.checkGeometry(doc, undefined, "c", checkMesh);
    expect(after).toMatchObject({ shells: 1, closed: true, outward: true, problems: [] });
    expect(m.build(doc).bodies.find((b) => b.id === "c")!.mesh.open).toBeFalsy();
  });
});

describe("Close holes as a timeline step (#864)", () => {
  it("makes an imported mesh with a gap a solid, which the check then finds sound", () => {
    const before = m.checkGeometry(holed(), undefined, "c", checkMesh);
    expect(before.problems.map((p) => p.kind)).toEqual(["hole"]);
    const doc = addFinish(holed(), { type: "closeHoles", part: "c", refs: [], size: 0 }, "h1");
    const after = m.checkGeometry(doc, undefined, "c", checkMesh);
    expect(after).toMatchObject({ closed: true, outward: true, problems: [] });
    expect(after.volume).toBeCloseTo(1000, 1);
    const built = m.build(doc);
    expect(built.failed).toEqual([]);
    expect(built.bodies.find((b) => b.id === "c")!.mesh.open).toBeFalsy();
  });
  it("closes a box that had a face taken off, and reads in the timeline", () => {
    let doc = addPart(newDoc("Box"), "box", "b");
    doc = addSurface(doc, { part: "b", refs: [0], distance: 0, how: "unstitch" }, "u", "lid");
    doc = addFinish(doc, { type: "closeHoles", part: "b", refs: [], size: 0 }, "h1");
    expect(m.checkGeometry(doc, undefined, "b", checkMesh)).toMatchObject({ closed: true, outward: true, problems: [] });
    expect(
      featureSummary(
        doc,
        doc.features.find((f) => f.id === "h1")!,
      ),
    ).toBe("Every hole of Box 1");
    expect(build(doc).failed.size).toBe(0);
  });
  it("says so when the body is already closed", () => {
    const doc = addFinish(addPart(newDoc("Box"), "box", "b"), { type: "closeHoles", part: "b", refs: [], size: 0 }, "h1");
    const built = m.build(doc);
    expect(built.failed.map(([, why]) => why).join()).toMatch(/already a closed solid/);
  });
});
