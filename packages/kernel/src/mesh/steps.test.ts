import { beforeAll, describe, expect, it } from "vitest";
import { addFinish, addImport, addPart, build, featureSummary, newDoc, type ModelDoc } from "../document";
import { loadOCCT, type OC } from "../occt/oc";
import { ModelBuilder } from "../occt/model";
import { writeStl } from "../export/mesh";
import { blobHash, toBase64 } from "../imports";
import { checkMesh } from "../check/mesh";
import { loadMeshTools, type MeshTools } from "./reduce";

// Weld, Remesh and Scale as timeline steps. Kept apart from reduce.test.ts so the two files run side by side: every
// test here sews a mesh into a body, which holds its worker for seconds at a time.
let oc: OC;
let tools: MeshTools;
beforeAll(async () => {
  oc = await loadOCCT();
  tools = await loadMeshTools();
}, 60_000);

function imported(t: Float32Array): ModelDoc {
  const u = new Uint8Array(writeStl("ball", [{ name: "ball", triangles: t }]));
  return addImport(
    newDoc("Ball"),
    { file: "ball.stl", format: "stl", blob: blobHash(u), data: toBase64(u), bodies: [{ id: "m", name: "ball" }], position: { x: 30, y: 0, z: 0 } },
    "imp",
  );
}
const builder = () => {
  const m = new ModelBuilder(oc);
  m.meshTools = tools;
  return m;
};

describe("Weld as a timeline step (#865)", () => {
  /** A 10 mm cube saved face by face, each face 0.004 mm short of the cube's edges, imported as the STL body "m". */
  function loose(): ModelDoc {
    const out: number[] = [];
    for (const [n, u, v] of [
      [0, 1, 2],
      [1, 2, 0],
      [2, 0, 1],
    ] as const)
      for (const side of [0, 10]) {
        const p = (a: number, b: number) => {
          const q = [0, 0, 0];
          q[n] = side;
          q[u] = a ? 9.996 : 0.004;
          q[v] = b ? 9.996 : 0.004;
          return q;
        };
        const quad = [p(0, 0), p(1, 0), p(1, 1), p(0, 1)];
        for (const i of side ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2]) out.push(...quad[i]!);
      }
    return imported(Float32Array.from(out));
  }
  it("closes an import whose faces almost meet: the check found gaps, and then finds a sound solid", () => {
    const m = builder();
    const before = m.checkGeometry(loose(), undefined, "m", checkMesh);
    expect(before.closed).toBe(false);
    const doc = addFinish(loose(), { type: "weld", part: "m", refs: [], size: 0.02 }, "w1");
    expect(doc.features.at(-1)!.name).toBe("Weld 1");
    expect(featureSummary(doc, doc.features.at(-1)!)).toBe("Corners of ball within 0.02 mm made one");
    const r = m.build(doc);
    expect(r.failed).toEqual([]);
    expect(r.bodies[0]!.measure.solids).toBe(1);
    const after = m.checkGeometry(doc, undefined, "m", checkMesh);
    expect(after).toMatchObject({ closed: true, outward: true, shells: 1, problems: [] });
    // Each corner goes to one of the three that met there, so the cube is a hair under its 1,000 mm³.
    expect(after.volume).toBeGreaterThan(997);
    expect(after.volume).toBeLessThanOrEqual(1000);
  }, 120_000);
  it("says what is wrong: a distance out of range, a body that is no mesh", () => {
    expect([...build(addFinish(loose(), { type: "weld", part: "m", refs: [], size: 0 }, "w1")).failed.values()]).toEqual([
      "Set the weld distance between 0.001 mm and 5 mm",
    ]);
    const plain = addFinish(addPart(newDoc("Box"), "box", "b"), { type: "weld", part: "b", refs: [], size: 0.02 }, "w1");
    expect(builder().build(plain).failed[0]?.[1]).toBe("Weld works on a mesh: an imported STL or 3MF, or a body after Tessellate. This body is not one.");
  }, 120_000);
});

describe("Remesh as a timeline step (#889)", () => {
  /** A 20 x 4 x 4 mm box (times `by`) as 12 long thin triangles, imported as the STL body "m". */
  function thin(by = 1): ModelDoc {
    const c = (i: number) => [i & 1 ? 20 * by : 0, i & 2 ? 4 * by : 0, i & 4 ? 4 * by : 0];
    const out: number[] = [];
    for (const q of [
      [0, 2, 3, 1],
      [4, 5, 7, 6],
      [0, 1, 5, 4],
      [2, 6, 7, 3],
      [0, 4, 6, 2],
      [1, 3, 7, 5],
    ])
      for (const i of [0, 1, 2, 0, 2, 3]) out.push(...c(q[i]!));
    return imported(Float32Array.from(out));
  }
  it("rebuilds an import in even triangles: still one sound solid of the same size", () => {
    const m = builder();
    const doc = addFinish(thin(), { type: "remesh", part: "m", refs: [], size: 2 }, "r1");
    expect(doc.features.at(-1)!.name).toBe("Remesh 1");
    expect(featureSummary(doc, doc.features.at(-1)!)).toBe("ball rebuilt in even triangles, edges about 2 mm");
    const r = m.build(doc);
    expect(r.failed).toEqual([]);
    expect(r.bodies[0]!.measure.solids).toBe(1);
    const after = m.checkGeometry(doc, undefined, "m", checkMesh);
    expect(after).toMatchObject({ closed: true, outward: true, shells: 1, problems: [] });
    expect(after.volume).toBeCloseTo(320, 1);
  }, 120_000);
  it("makes more than 50,000 triangles on a mesh held as triangles, which an import sewn into faces is refused", () => {
    const doc = addFinish(thin(), { type: "remesh", part: "m", refs: [], size: 0.12 }, "r1");
    // An import from before meshes were held as triangles: its result would have to be sewn.
    const sewn = { ...doc, features: doc.features.map((f) => (f.type === "import" ? { ...f, skin: undefined } : f)) };
    expect(builder().build(sewn).failed[0]?.[1]).toMatch(/too many to work with/);
    const r = builder().build(doc);
    expect(r.failed).toEqual([]);
    expect(r.bodies[0]!.mesh.indices.length / 3).toBeGreaterThan(50_000);
    expect(r.bodies[0]!.measure.solids).toBe(1);
    expect(r.bodies[0]!.measure.volume).toBeCloseTo(320, 1);
  }, 300_000);
  it("says what is wrong: a length out of range, too many triangles, a body that is no mesh", () => {
    expect([...build(addFinish(thin(), { type: "remesh", part: "m", refs: [], size: 0 }, "r1")).failed.values()]).toEqual([
      "Set the edge length between 0.1 mm and 50 mm",
    ]);
    const fine = builder().build(addFinish(thin(10), { type: "remesh", part: "m", refs: [], size: 0.1 }, "r1"));
    expect(fine.failed[0]?.[1]).toMatch(/^That edge length would make about \d+ triangles, too many to work with\. Use a longer one\.$/);
    const plain = addFinish(addPart(newDoc("Box"), "box", "b"), { type: "remesh", part: "b", refs: [], size: 2 }, "r1");
    expect(builder().build(plain).failed[0]?.[1]).toBe("Remesh works on a mesh: an imported STL or 3MF, or a body after Tessellate. This body is not one.");
  }, 120_000);
});

describe("Scale as a timeline step (#894)", () => {
  /** A 1 inch cube saved as if inches were millimetres: 1 x 1 x 1, standing on the floor, imported as the STL body "m". */
  function inch(): ModelDoc {
    const c = (i: number) => [i & 1 ? 1 : 0, i & 2 ? 1 : 0, i & 4 ? 1 : 0];
    const out: number[] = [];
    for (const q of [
      [0, 2, 3, 1],
      [4, 5, 7, 6],
      [0, 1, 5, 4],
      [2, 6, 7, 3],
      [0, 4, 6, 2],
      [1, 3, 7, 5],
    ])
      for (const i of [0, 1, 2, 0, 2, 3]) out.push(...c(q[i]!));
    return imported(Float32Array.from(out));
  }
  it("turns an inch cube into 25.4 mm, still one sound solid", () => {
    const m = builder();
    const doc = addFinish(inch(), { type: "scale", part: "m", refs: [], size: 2540 }, "s1");
    expect(doc.features.at(-1)!.name).toBe("Scale 1");
    expect(featureSummary(doc, doc.features.at(-1)!)).toBe("ball scaled to 2540% of its size");
    const r = m.build(doc);
    expect(r.failed).toEqual([]);
    expect(r.bodies[0]!.measure.solids).toBe(1);
    const after = m.checkGeometry(doc, undefined, "m", checkMesh);
    expect(after).toMatchObject({ closed: true, outward: true, shells: 1, problems: [] });
    expect(after.volume).toBeCloseTo(25.4 ** 3, 0);
  }, 120_000);
  it("says what is wrong: a scale out of range, a body that is no mesh", () => {
    expect([...build(addFinish(inch(), { type: "scale", part: "m", refs: [], size: 0 }, "s1")).failed.values()]).toEqual([
      "Set the scale between 1% and 10,000%",
    ]);
    const plain = addFinish(addPart(newDoc("Box"), "box", "b"), { type: "scale", part: "b", refs: [], size: 200 }, "s1");
    expect(builder().build(plain).failed[0]?.[1]).toBe("Scale works on a mesh: an imported STL or 3MF, or a body after Tessellate. This body is not one.");
  }, 120_000);
});
