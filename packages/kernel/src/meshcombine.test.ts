import { beforeAll, describe, expect, it } from "vitest";
import { addCombine, addFinish, addImport, addPart, addSplit, changeParts, newDoc, type ModelDoc } from "./document";
import { loadOCCT, type OC } from "./occt/oc";
import { ModelBuilder } from "./occt/model";
import { box as boxShape, place, sphere, valid } from "./occt/shapes";
import { skinShape } from "./occt/skinshape";
import { skinOf } from "./mesh/skin";
import { triangles } from "./occt/export";
import { writeStl } from "./export/mesh";
import { blobHash, toBase64 } from "./imports";
import { cornerMesh, loadMeshCombine, type MeshCombine } from "./mesh/combine";

let oc: OC;
let combine: MeshCombine;
beforeAll(async () => {
  oc = await loadOCCT();
  combine = await loadMeshCombine();
}, 60_000);

/** A box as loose triangles, wound outwards. */
function box(min: number[], max: number[]): number[] {
  const c = (i: number) => [i & 1 ? max[0]! : min[0]!, i & 2 ? max[1]! : min[1]!, i & 4 ? max[2]! : min[2]!];
  return [
    [0, 2, 3, 1],
    [4, 5, 7, 6],
    [0, 1, 5, 4],
    [2, 6, 7, 3],
    [0, 4, 6, 2],
    [1, 3, 7, 5],
  ].flatMap(([a, b, d, e]) => [a!, b!, d!, a!, d!, e!].flatMap(c));
}
function withImport(doc: ModelDoc, id: string, t: ArrayLike<number>, position = { x: 0, y: 0, z: 0 }): ModelDoc {
  const u = new Uint8Array(writeStl(id, [{ name: id, triangles: Float32Array.from(t) }]));
  return addImport(doc, { file: `${id}.stl`, format: "stl", blob: blobHash(u), data: toBase64(u), bodies: [{ id, name: id }], position }, `imp-${id}`);
}
/** A model with a 20 mm mesh cube `c` and a 20 mm box `b` that overlaps one corner of it. */
function cubeAndBox(): ModelDoc {
  let doc = withImport(newDoc("M"), "c", box([0, 0, 0], [20, 20, 20]));
  doc = addPart(doc, "box", "b");
  doc = changeParts(doc, ["b"], "size", { x: 20, y: 20, z: 20 });
  return changeParts(doc, ["b"], "position", { x: 12, y: 13, z: 5 });
}
const builder = (on = true) => {
  const m = new ModelBuilder(oc);
  if (on) m.meshCombine = combine;
  return m;
};
const built = (m: ModelBuilder, doc: ModelDoc, id = "c") => {
  const r = m.build(doc);
  return { failed: r.failed, ids: r.bodies.map((b) => b.id), ...r.bodies.find((b) => b.id === id)! };
};

describe("Combine on a mesh held as triangles (#892)", () => {
  it("joins, cuts and intersects a mesh with a solid to the same volume as the solid route", () => {
    for (const op of ["join", "cut", "intersect"] as const) {
      const doc = addCombine(cubeAndBox(), { mode: "combine", target: "c", tools: [{ id: "b", op }] }, "j");
      const now = built(builder(), doc);
      const was = built(builder(false), doc);
      expect(now.failed).toEqual([]);
      expect(now.ids).toEqual(["c"]);
      expect(now.measure.solids).toBe(1);
      expect(now.measure.volume).toBeGreaterThan(100);
      expect(now.measure.volume).toBeCloseTo(was.measure.volume, 2);
      expect(now.measure.area).toBeCloseTo(was.measure.area, 2);
      for (let k = 0; k < 3; k++) expect(now.measure.centroid[k]).toBeCloseTo(was.measure.centroid[k]!, 3);
    }
  }, 120_000);

  it("joins two meshes, wherever each one stands", () => {
    let doc = withImport(newDoc("M"), "c", box([0, 0, 0], [20, 20, 20]), { x: 5, y: 0, z: 0 });
    doc = withImport(doc, "d", box([0, 0, 0], [20, 20, 20]), { x: 15, y: 10, z: 0 });
    doc = changeParts(doc, ["d"], "rotation", { x: 0, y: 0, z: 90 });
    doc = addCombine(doc, { mode: "combine", target: "c", tools: [{ id: "d", op: "join" }] }, "j");
    const now = built(builder(), doc);
    const was = built(builder(false), doc);
    expect(now.failed).toEqual([]);
    expect(now.measure.solids).toBe(1);
    expect(now.measure.volume).toBeGreaterThan(8000);
    expect(now.measure.volume).toBeLessThan(16_000);
    expect(now.measure.volume).toBeCloseTo(was.measure.volume, 2);
  }, 120_000);

  it("cuts a mesh too big for the solid route, in seconds", () => {
    const t = triangles(oc, sphere(oc, { x: 40, y: 40, z: 40 }), 0.003);
    expect(t.length / 9).toBeGreaterThan(40_000);
    let doc = withImport(newDoc("M"), "c", t);
    doc = addPart(doc, "box", "b");
    doc = changeParts(doc, ["b"], "position", { x: 0, y: 0, z: 0 });
    doc = addCombine(doc, { mode: "combine", target: "c", tools: [{ id: "b", op: "cut" }] }, "j");
    const whole = built(builder(), withImport(newDoc("M"), "c", t)).measure.volume;
    const t0 = performance.now();
    const now = built(builder(), doc);
    expect(performance.now() - t0).toBeLessThan(8000);
    expect(now.failed).toEqual([]);
    expect(now.measure.solids).toBe(1);
    expect(now.measure.volume).toBeLessThan(whole - 100);
    expect(now.mesh.indices.length / 3).toBeGreaterThan(30_000);
  }, 300_000);

  it("gives a later solid step the same body it drew", () => {
    // Erase a face of the cut mesh and fill it again: the faces are numbered on the triangle body.
    let doc = addCombine(cubeAndBox(), { mode: "combine", target: "c", tools: [{ id: "b", op: "cut" }] }, "j");
    const drawn = built(builder(), doc);
    doc = addFinish(doc, { type: "deleteFace", part: "c", refs: [0], size: 0, fill: true }, "ef");
    const after = built(builder(), doc);
    expect(after.failed).toEqual([]);
    expect(after.measure.faces).toBe(drawn.measure.faces);
    expect(after.measure.volume).toBeCloseTo(drawn.measure.volume, 3);
  }, 120_000);

  it("builds a valid solid from a curved mesh, and from one that has been cut", () => {
    // Corners of a flat run of triangles sit a hair off its plane: OpenCascade must still call the body valid.
    const snap = (t: Float32Array) => t.map((v) => Math.round(v * 1e4) / 1e4);
    for (const fine of [0.05, 0.01]) {
      const ball = snap(triangles(oc, sphere(oc, { x: 20, y: 20, z: 20 }), fine));
      expect(valid(oc, skinShape(oc, skinOf(ball)).shape), `ball at ${fine}`).toBe(true);
      const corner = snap(triangles(oc, place(oc, boxShape(oc, { x: 20, y: 20, z: 20 }), { position: { x: 10, y: 10, z: 10 } }), fine));
      const cut = skinShape(oc, skinOf(combine("cut", cornerMesh(ball), [cornerMesh(corner)])));
      expect(cut.open).toBe(false);
      expect(valid(oc, cut.shape), `cut ball at ${fine}`).toBe(true);
    }
  }, 120_000);

  it("splits a mesh too big for the solid route along a plane, into two capped halves", () => {
    const t = triangles(oc, sphere(oc, { x: 40, y: 40, z: 40 }), 0.003);
    const whole = withImport(newDoc("M"), "c", t);
    const all = built(builder(), whole).measure.volume;
    const doc = addSplit(whole, { part: "c", plane: "XY", offset: 12, keep: "both" }, "s", "top");
    const m = builder();
    const t0 = performance.now();
    const r = m.build(doc);
    expect(performance.now() - t0).toBeLessThan(10_000);
    expect(r.failed).toEqual([]);
    const [low, high] = ["c", "top"].map((id) => r.bodies.find((b) => b.id === id)!);
    expect(low!.measure.solids).toBe(1);
    expect(high!.measure.solids).toBe(1);
    expect(low!.measure.volume + high!.measure.volume).toBeCloseTo(all, 1);
    expect(low!.measure.bbox.max[2]).toBeCloseTo(12, 3);
    expect(high!.measure.bbox.min[2]).toBeCloseTo(12, 3);
    // The cap is one flat face.
    expect(low!.measure.volume).toBeLessThan(high!.measure.volume);
  }, 300_000);

  it("splits a big mesh that came in with a hole, once Close holes has closed it", () => {
    // A ball too big for the solid route with its top left off.
    const p = (i: number, j: number) => {
      const a = (Math.PI * i) / 200;
      const b = (2 * Math.PI * (j % 200)) / 200;
      return [20 * Math.sin(a) * Math.cos(b), 20 * Math.sin(a) * Math.sin(b), 20 * Math.cos(a)];
    };
    const t: number[] = [];
    for (let i = 16; i < 200; i++)
      for (let j = 0; j < 200; j++) {
        t.push(...p(i, j), ...p(i + 1, j + 1), ...p(i, j + 1));
        if (i < 199) t.push(...p(i, j), ...p(i + 1, j), ...p(i + 1, j + 1));
      }
    expect(t.length / 9).toBeGreaterThan(70_000);
    const open = withImport(newDoc("M"), "c", t);
    // With the hole it is left to the solid route, which a mesh this size is too big for.
    const refused = builder().build(addSplit(open, { part: "c", plane: "XY", offset: 20, keep: "both" }, "s", "top"));
    expect(new Map(refused.failed).get("s")).toMatch(/Reduce it first/);
    const closed = addFinish(open, { type: "closeHoles", part: "c", refs: [], size: 0 }, "h");
    const r = builder().build(addSplit(closed, { part: "c", plane: "XY", offset: 20, keep: "both" }, "s", "top"));
    expect(r.failed).toEqual([]);
    const [low, high] = ["c", "top"].map((id) => r.bodies.find((x) => x.id === id)!);
    expect(low!.measure.solids).toBe(1);
    expect(high!.measure.solids).toBe(1);
    expect(low!.measure.bbox.max[2]).toBeCloseTo(20, 3);
    expect(high!.measure.bbox.min[2]).toBeCloseTo(20, 3);
  }, 300_000);

  it("splits a small mesh to the same halves as the solid route, and leaves one with a gap to that route", () => {
    const cube = withImport(newDoc("M"), "c", box([0, 0, 0], [20, 20, 20]));
    const doc = addSplit(cube, { part: "c", plane: "YZ", offset: 5, keep: "both" }, "s", "other");
    const now = builder().build(doc);
    const was = builder(false).build(doc);
    expect(now.failed).toEqual([]);
    for (const id of ["c", "other"])
      expect(now.bodies.find((b) => b.id === id)!.measure.volume).toBeCloseTo(was.bodies.find((b) => b.id === id)!.measure.volume, 3);
    const open = withImport(newDoc("M"), "c", box([0, 0, 0], [20, 20, 20]).slice(18));
    const gapped = addSplit(open, { part: "c", plane: "YZ", offset: 5, keep: "both" }, "s", "other");
    expect(builder().build(gapped).failed).toEqual(builder(false).build(gapped).failed);
  }, 120_000);

  it("refuses a mesh with a gap, pointing to Check geometry, and leaves it drawn", () => {
    let doc = withImport(newDoc("M"), "c", box([0, 0, 0], [20, 20, 20]).slice(18));
    doc = addPart(doc, "box", "b");
    doc = addCombine(doc, { mode: "combine", target: "c", tools: [{ id: "b", op: "cut" }] }, "j");
    const r = built(builder(), doc);
    expect(new Map(r.failed).get("j")).toMatch(/This mesh has gaps, so it can't be combined\. Check geometry finds them/);
    expect(r.measure.faces).toBe(5);
  }, 120_000);
});
