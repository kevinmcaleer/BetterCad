import { beforeAll, describe, expect, it } from "vitest";
import { addCombine, addFinish, addImport, addPart, changeParts, newDoc, type ModelDoc } from "./document";
import { loadOCCT, type OC } from "./occt/oc";
import { ModelBuilder } from "./occt/model";
import { sphere } from "./occt/shapes";
import { triangles } from "./occt/export";
import { readStl, writeStl } from "./export/mesh";
import { Exporter } from "./occt/exporter";

import { blobHash, toBase64 } from "./imports";
import { loadBcad, saveBcad } from "./bcad";

let oc: OC;
beforeAll(async () => {
  oc = await loadOCCT();
}, 60_000);

/** A 10 × 20 × 30 mm block as loose triangles, wound outwards. */
function block(): number[] {
  const c = (i: number) => [i & 1 ? 10 : 0, i & 2 ? 20 : 0, i & 4 ? 30 : 0];
  return [
    [0, 2, 3, 1],
    [4, 5, 7, 6],
    [0, 1, 5, 4],
    [2, 6, 7, 3],
    [0, 4, 6, 2],
    [1, 3, 7, 5],
  ].flatMap(([a, b, d, e]) => [a!, b!, d!, a!, d!, e!].flatMap(c));
}
function imported(t: ArrayLike<number>, position = { x: 30, y: 0, z: 0 }): ModelDoc {
  const u = new Uint8Array(writeStl("part", [{ name: "part", triangles: Float32Array.from(t) }]));
  return addImport(
    newDoc("I"),
    { file: "part.stl", format: "stl", blob: blobHash(u), data: toBase64(u), bodies: [{ id: "c", name: "part" }], position },
    "imp",
  );
}
/** The same model as an import made before meshes were held as triangles. */
const old = (doc: ModelDoc): ModelDoc => ({ ...doc, features: doc.features.map((f) => (f.type === "import" ? { ...f, skin: undefined } : f)) });
const body = (m: ModelBuilder, doc: ModelDoc) => {
  const r = m.build(doc);
  return { failed: r.failed, ...r.bodies.find((b) => b.id === "c")! };
};

describe("an imported mesh held as triangles (#854)", () => {
  it("marks new STL imports, keeps the mark through a save, and leaves STEP alone", () => {
    const doc = imported(block());
    expect(doc.features[0]).toMatchObject({ type: "import", skin: true });
    const back = loadBcad(saveBcad(doc));
    expect("doc" in back && back.doc.features[0]).toMatchObject({ skin: true });
  });

  it("gives the same body as sewing did: size, faces, volume, centre and inertia, where it stands and turned", () => {
    let doc = imported(block());
    doc = changeParts(doc, ["c"], "rotation", { x: 0, y: 0, z: 90 });
    const now = body(new ModelBuilder(oc), doc);
    const was = body(new ModelBuilder(oc), old(doc));
    expect(now.failed).toEqual([]);
    expect(now.measure).toMatchObject({ solids: 1, faces: 6, edges: 12, vertices: 8 });
    expect(now.measure.volume).toBeCloseTo(was.measure.volume, 6);
    expect(now.measure.area).toBeCloseTo(was.measure.area, 6);
    for (let k = 0; k < 3; k++) {
      expect(now.measure.centroid[k]).toBeCloseTo(was.measure.centroid[k]!, 5);
      expect(now.measure.bbox.min[k]).toBeCloseTo(was.measure.bbox.min[k]!, 5);
      expect(now.measure.bbox.max[k]).toBeCloseTo(was.measure.bbox.max[k]!, 5);
    }
    for (let k = 0; k < 6; k++) expect(now.measure.inertia[k]).toBeCloseTo(was.measure.inertia[k]!, 2);
    expect(now.mesh.indices.length).toBe(was.mesh.indices.length);
    expect(now.mesh.open).toBeUndefined();
  }, 120_000);

  it("draws a mesh too big for OpenCascade, and tells a solid tool to reduce it first", () => {
    const t = triangles(oc, sphere(oc, { x: 40, y: 40, z: 40 }), 0.003);
    expect(t.length / 9).toBeGreaterThan(40_000);
    const m = new ModelBuilder(oc);
    const t0 = performance.now();
    const b = body(m, imported(t));
    expect(performance.now() - t0).toBeLessThan(5000);
    expect(b.failed).toEqual([]);
    expect(b.measure.solids).toBe(1);
    expect(b.measure.volume).toBeGreaterThan(33_400);
    // Combine needs the OpenCascade body, which a mesh this size can't have.
    let doc = addPart(imported(t), "box", "b");
    doc = addCombine(doc, { mode: "combine", target: "c", tools: [{ id: "b", op: "cut" }] }, "j");
    const cut = m.build(doc);
    expect(new Map(cut.failed).get("j")).toMatch(/too many for this tool\. Reduce it first/);
    // The mesh is still there, as it stood.
    expect(cut.bodies.find((x) => x.id === "c")!.measure.solids).toBe(1);
  }, 300_000);

  it("exports a mesh too big for OpenCascade as its own triangles, and weighs it", () => {
    const t = triangles(oc, sphere(oc, { x: 40, y: 40, z: 40 }), 0.003);
    const doc = imported(t);
    const m = new ModelBuilder(oc);
    const x = new Exporter(oc, m);
    for (const format of ["stl", "3mf"] as const) {
      const r = x.export({ doc, bodies: null, format, deflection: 0.1, name: "Ball" });
      // A flat or repeated triangle aside, every triangle of the file goes out again.
      expect(r.triangles).toBeGreaterThan(t.length / 9 - 10);
      expect(r.triangles).toBeLessThanOrEqual(t.length / 9);
      expect(r.files[0]!.data.byteLength).toBeGreaterThan(100_000);
    }
    expect(x.estimate({ doc, bodies: null, format: "stl", deflection: 0.1 }).triangles).toBeGreaterThan(t.length / 9 - 10);
    const back = readStl(x.export({ doc, bodies: null, format: "stl", deflection: 0.1, name: "Ball", keepPosition: true }).files[0]!.data);
    const again = body(new ModelBuilder(oc), imported(back, { x: 0, y: 0, z: 0 }));
    expect(again.measure.solids).toBe(1);
    expect(again.measure.volume).toBeCloseTo(body(m, doc).measure.volume, 1);
    const mass = m.mass(doc);
    expect(mass).toHaveLength(1);
    expect(mass[0]!.mass).toBeGreaterThan(1);
  }, 300_000);

  it("lets a solid tool work on a small one, with the faces numbered as they are drawn", () => {
    // Erase the face drawn as number 0 and fill the gap: still a 6,000 mm³ block.
    const doc = addFinish(imported(block()), { type: "deleteFace", part: "c", refs: [0], size: 0, fill: true }, "ef");
    const b = body(new ModelBuilder(oc), doc);
    expect(b.failed).toEqual([]);
    expect(b.measure).toMatchObject({ solids: 1, faces: 6 });
    expect(b.measure.volume).toBeCloseTo(6000, 3);
  }, 120_000);

  it("keeps a file with a gap as a body with no solid in it, not marked as a surface", () => {
    const b = body(new ModelBuilder(oc), imported(block().slice(18)));
    expect(b.measure.solids).toBe(0);
    expect(b.mesh.open).toBeUndefined();
    expect(b.measure.faces).toBe(5);
  });
});
