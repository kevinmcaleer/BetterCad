import { beforeAll, describe, expect, it } from "vitest";
import { addImport, addPart, addSeparate, build, featureSummary, newDoc, type ModelDoc } from "./document";
import { loadOCCT, type OC } from "./occt/oc";
import { ModelBuilder } from "./occt/model";
import { writeStl } from "./export/mesh";
import { blobHash, toBase64 } from "./imports";
import { checkMesh } from "./check/mesh";
import { loadBcad, saveBcad } from "./bcad";

let oc: OC;
let m: ModelBuilder;
beforeAll(async () => {
  oc = await loadOCCT();
  m = new ModelBuilder(oc);
}, 60_000);

/** A cube of loose triangles, `size` mm, with its low corner at x. */
function cube(size: number, x: number): number[] {
  const c = (i: number) => [x + (i & 1 ? size : 0), i & 2 ? size : 0, i & 4 ? size : 0];
  return [
    [0, 2, 3, 1],
    [4, 5, 7, 6],
    [0, 1, 5, 4],
    [2, 6, 7, 3],
    [0, 4, 6, 2],
    [1, 3, 7, 5],
  ].flatMap(([a, b, d, e]) => [a!, b!, d!, a!, d!, e!].flatMap(c));
}

/** One STL holding three cubes, 3, 10 and 6 mm, imported as the body "c" named "kit". */
function kit(): ModelDoc {
  const u = new Uint8Array(writeStl("kit", [{ name: "kit", triangles: Float32Array.from([...cube(3, 0), ...cube(10, 10), ...cube(6, 30)]) }]));
  return addImport(
    newDoc("Kit"),
    { file: "kit.stl", format: "stl", blob: blobHash(u), data: toBase64(u), bodies: [{ id: "c", name: "kit" }], position: { x: 0, y: 0, z: 0 } },
    "imp",
  );
}

describe("Separate as a timeline step (#893)", () => {
  it("makes a body for each piece of an imported mesh, biggest first, each a solid", () => {
    expect(m.checkGeometry(kit(), undefined, "c", checkMesh).shells).toBe(3);
    const doc = addSeparate(kit(), "c", 3, "s1");
    const f = doc.features.at(-1)!;
    expect(f).toMatchObject({ type: "separate", name: "Separate 1", bodies: [{ name: "kit (2)" }, { name: "kit (3)" }] });
    expect(featureSummary(doc, f)).toBe("kit into 3 bodies, one for each piece");
    const built = m.build(doc);
    expect(built.failed).toEqual([]);
    expect(build(doc).parts.map((p) => p.name)).toEqual(["kit", "kit (2)", "kit (3)"]);
    const ids = build(doc).parts.map((p) => p.id);
    expect(built.bodies.map((b) => b.id)).toEqual(ids);
    const volumes = ids.map((id) => m.checkGeometry(doc, undefined, id, checkMesh));
    expect(volumes.map((v) => Math.round(v.volume))).toEqual([1000, 216, 27]);
    for (const v of volumes) expect(v).toMatchObject({ shells: 1, closed: true, outward: true, problems: [] });
    for (const b of built.bodies) expect(b.mesh.open).toBeFalsy();
  }, 120_000);

  it("leaves the rest with the source when fewer bodies are asked for than there are pieces", () => {
    const doc = addSeparate(kit(), "c", 2, "s1");
    const ids = build(doc).parts.map((p) => p.id);
    expect(ids).toHaveLength(2);
    const [src, second] = ids.map((id) => m.checkGeometry(doc, undefined, id, checkMesh));
    expect(src!.shells).toBe(2);
    expect(second).toMatchObject({ shells: 1, closed: true });
    expect(Math.round(second!.volume)).toBe(216);
  }, 120_000);

  it("survives a save and a load", () => {
    const doc = addSeparate(kit(), "c", 3, "s1");
    const back = loadBcad(saveBcad(doc));
    expect("doc" in back && back.doc.features.at(-1)).toEqual(doc.features.at(-1));
  });

  it("says a body in one piece has nothing to separate", () => {
    const doc = addSeparate(addPart(newDoc("Box"), "box", "b"), "b", 2, "s1");
    const built = m.build(doc);
    expect(built.failed.map(([, why]) => why)).toEqual(["This body is one piece, so there is nothing to separate."]);
  }, 120_000);
});
