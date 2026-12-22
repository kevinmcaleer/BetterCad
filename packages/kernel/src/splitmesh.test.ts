import { beforeAll, describe, expect, it } from "vitest";
import { addFinish, addImport, addSplit, build, newDoc, type ModelDoc } from "./document";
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

/** A 10 mm cube of loose triangles imported as the STL body "c"; `lid` false leaves its top face out. */
function cube(lid: boolean): ModelDoc {
  const c = (i: number) => [i & 1 ? 10 : 0, i & 2 ? 10 : 0, i & 4 ? 10 : 0];
  const soup = [[0, 2, 3, 1], ...(lid ? [[4, 5, 7, 6]] : []), [0, 1, 5, 4], [2, 6, 7, 3], [0, 4, 6, 2], [1, 3, 7, 5]].flatMap(([a, b, d, e]) =>
    [a!, b!, d!, a!, d!, e!].flatMap(c),
  );
  const u = new Uint8Array(writeStl("part", [{ name: "part", triangles: Float32Array.from(soup) }]));
  return addImport(
    newDoc("Imports"),
    { file: "part.stl", format: "stl", blob: blobHash(u), data: toBase64(u), bodies: [{ id: "c", name: "part" }], position: { x: 0, y: 0, z: 0 } },
    "imp",
  );
}

describe("Split body on an imported mesh (#887)", () => {
  it("cuts a closed mesh flat and fills the cut: the half kept is a sound solid", () => {
    const doc = addSplit(cube(true), { part: "c", plane: "XY", offset: 4, keep: "back" }, "s1");
    const built = m.build(doc);
    expect(built.failed).toEqual([]);
    const r = m.checkGeometry(doc, undefined, "c", checkMesh);
    expect(r).toMatchObject({ shells: 1, closed: true, outward: true, problems: [] });
    expect(r.volume).toBeCloseTo(400, 1);
  }, 120_000);

  it("cuts a mesh with a gap too, keeping both sides: each stays open where the mesh was or the cut is", () => {
    const doc = addSplit(cube(false), { part: "c", plane: "XY", offset: 4, keep: "both" }, "s1", "c2");
    const built = m.build(doc);
    expect(built.failed).toEqual([]);
    expect(build(doc).parts.map((p) => p.id)).toEqual(["c", "c2"]);
    for (const id of ["c", "c2"]) expect(m.checkGeometry(doc, undefined, id, checkMesh).closed).toBe(false);
    const heights = built.bodies.map((b) => {
      let lo = Infinity;
      let hi = -Infinity;
      for (let i = 2; i < b.mesh.positions.length; i += 3) {
        lo = Math.min(lo, b.mesh.positions[i]!);
        hi = Math.max(hi, b.mesh.positions[i]!);
      }
      return Math.round(hi - lo);
    });
    expect(heights.sort()).toEqual([4, 6]);
  }, 120_000);

  it("then closes the open half into a solid with Close holes", () => {
    let doc = addSplit(cube(false), { part: "c", plane: "XY", offset: 4, keep: "back" }, "s1");
    doc = addFinish(doc, { type: "closeHoles", part: "c", refs: [], size: 0 }, "h1");
    expect(m.build(doc).failed).toEqual([]);
    const r = m.checkGeometry(doc, undefined, "c", checkMesh);
    expect(r).toMatchObject({ closed: true, outward: true, problems: [] });
    expect(r.volume).toBeCloseTo(400, 1);
  }, 120_000);
});
