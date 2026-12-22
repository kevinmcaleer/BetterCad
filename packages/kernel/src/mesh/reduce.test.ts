import { beforeAll, describe, expect, it } from "vitest";
import { addFinish, addImport, addPart, addSplit, build, featureSummary, newDoc, type ModelDoc } from "../document";
import { loadOCCT, type OC } from "../occt/oc";
import { ModelBuilder } from "../occt/model";
import { sphere as ball } from "../occt/shapes";
import { triangles } from "../occt/export";
import { writeStl } from "../export/mesh";
import { blobHash, toBase64 } from "../imports";
import { checkMesh } from "../check/mesh";
import { loadMeshTools, type MeshTools } from "./reduce";

let oc: OC;
let tools: MeshTools;
let sphere: Float32Array;
beforeAll(async () => {
  oc = await loadOCCT();
  tools = await loadMeshTools();
  // A 20 mm ball, meshed finely: a few thousand triangles, as a slicer would save it.
  sphere = triangles(oc, ball(oc, { x: 20, y: 20, z: 20 }), 0.03);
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

describe("Reduce (#888)", () => {
  it("thins a mesh to about the share asked for and keeps its shape", () => {
    const n = sphere.length / 9;
    expect(n).toBeGreaterThan(500);
    const out = tools.reduce(sphere, 0.25);
    expect(out.length / 9).toBeLessThanOrEqual(n * 0.26);
    expect(out.length / 9).toBeGreaterThan(n * 0.2);
    const r = checkMesh(out);
    expect(r).toMatchObject({ closed: true, outward: true, problems: [] });
    // A ball of 10 mm radius holds 4,188.8 mm³; a quarter of the triangles still holds it within 2%.
    expect(Math.abs(r.volume - 4188.8) / 4188.8).toBeLessThan(0.02);
  });
  it("leaves the rim of an open mesh where it was", () => {
    const zs = Array.from(sphere).filter((_v, i) => i % 3 === 2);
    const mid = (Math.min(...zs) + Math.max(...zs)) / 2;
    const top = Float32Array.from(
      Array.from({ length: sphere.length / 9 }, (_x, i) => i).flatMap((i) =>
        Math.min(sphere[i * 9 + 2]!, sphere[i * 9 + 5]!, sphere[i * 9 + 8]!) >= mid - 0.001 ? [...sphere.subarray(i * 9, i * 9 + 9)] : [],
      ),
    );
    const before = checkMesh(top).problems.find((p) => p.kind === "hole")!.groups[0]!;
    const after = checkMesh(tools.reduce(top, 0.3)).problems.find((p) => p.kind === "hole")!.groups[0]!;
    expect(after.length).toBeCloseTo(before.length!, 3);
    expect(after.box.min[2]).toBeCloseTo(before.box.min[2]!, 4);
  });
  it("is a timeline step on an imported mesh: the body has fewer triangles and is still a solid where it stood", () => {
    const m = builder();
    const d0 = imported(sphere);
    const whole = m.build(d0).bodies[0]!;
    const doc = addFinish(d0, { type: "reduce", part: "m", refs: [], size: 25 }, "r1");
    expect(doc.features.at(-1)!.name).toBe("Reduce 1");
    expect(featureSummary(doc, doc.features.at(-1)!)).toBe("ball thinned to 25% of its triangles");
    const r = m.build(doc);
    expect(r.failed).toEqual([]);
    const b = r.bodies[0]!;
    expect(b.mesh.open).toBeFalsy();
    expect(b.measure.solids).toBe(1);
    expect(b.measure.faces).toBeLessThan(whole.measure.faces * 0.3);
    expect(Math.abs(b.measure.volume - whole.measure.volume) / whole.measure.volume).toBeLessThan(0.02);
    expect(b.measure.centroid[0]).toBeCloseTo(30, 1);
    // A second Reduce thins what the first left.
    const twice = m.build(addFinish(doc, { type: "reduce", part: "m", refs: [], size: 50 }, "r2"));
    expect(twice.failed).toEqual([]);
    expect(twice.bodies[0]!.measure.faces).toBeLessThan(b.measure.faces * 0.6);
  }, 120_000);
  it("says what is wrong: a share out of range, a body that is no mesh, tools not loaded", () => {
    const d0 = imported(sphere);
    expect([...build(addFinish(d0, { type: "reduce", part: "m", refs: [], size: 100 }, "r1")).failed.values()]).toEqual([
      "Keep between 1% and 99% of the triangles",
    ]);
    const plain = addFinish(addPart(newDoc("Box"), "box", "b"), { type: "reduce", part: "b", refs: [], size: 50 }, "r1");
    expect(builder().build(plain).failed[0]?.[1]).toBe("Reduce works on a mesh: an imported STL or 3MF, or a body after Tessellate. This body is not one.");
    const cold = new ModelBuilder(oc).build(addFinish(d0, { type: "reduce", part: "m", refs: [], size: 50 }, "r1"));
    expect(cold.failed[0]?.[1]).toMatch(/still loading/);
  }, 120_000);
});

describe("Smooth as a timeline step (#890)", () => {
  it("smooths an imported mesh: same triangles, still a solid of the same size, and it mixes with Reduce", () => {
    const m = builder();
    const d0 = imported(sphere);
    const whole = m.build(d0).bodies[0]!;
    const doc = addFinish(d0, { type: "smooth", part: "m", refs: [], size: 50 }, "s1");
    expect(doc.features.at(-1)!.name).toBe("Smooth 1");
    expect(featureSummary(doc, doc.features.at(-1)!)).toBe("ball smoothed, strength 50%");
    const r = m.build(doc);
    expect(r.failed).toEqual([]);
    const b = r.bodies[0]!;
    expect(b.mesh.open).toBeFalsy();
    expect(b.measure.solids).toBe(1);
    expect(b.measure.faces).toBe(whole.measure.faces);
    expect(Math.abs(b.measure.volume - whole.measure.volume) / whole.measure.volume).toBeLessThan(0.02);
    const both = m.build(addFinish(doc, { type: "reduce", part: "m", refs: [], size: 50 }, "r1"));
    expect(both.failed).toEqual([]);
    expect(both.bodies[0]!.measure.faces).toBeLessThan(b.measure.faces * 0.6);
  }, 120_000);
  it("says what is wrong: a strength out of range, a body that is no mesh", () => {
    const d0 = imported(sphere);
    expect([...build(addFinish(d0, { type: "smooth", part: "m", refs: [], size: 0 }, "s1")).failed.values()]).toEqual(["Set the strength between 1% and 100%"]);
    const plain = addFinish(addPart(newDoc("Box"), "box", "b"), { type: "smooth", part: "b", refs: [], size: 50 }, "s1");
    expect(builder().build(plain).failed[0]?.[1]).toBe("Smooth works on a mesh: an imported STL or 3MF, or a body after Tessellate. This body is not one.");
  }, 120_000);
});

describe("Tessellate as a timeline step (#896)", () => {
  const can = () => addFinish(addPart(newDoc("Can"), "cylinder", "c"), { type: "tessellate", part: "c", refs: [], size: 0.1 }, "t1");
  it("turns a solid into a mesh of the same shape: many flat faces, still one closed solid", () => {
    const m = builder();
    const doc = can();
    expect(doc.features.at(-1)!.name).toBe("Tessellate 1");
    expect(featureSummary(doc, doc.features.at(-1)!)).toBe("Cylinder 1 made a mesh, within 0.1 mm of its shape");
    const exact = m.build(addPart(newDoc("Can"), "cylinder", "c")).bodies[0]!;
    const r = m.build(doc);
    expect(r.failed).toEqual([]);
    const b = r.bodies[0]!;
    expect(b.measure.solids).toBe(1);
    expect(b.measure.faces).toBeGreaterThan(20);
    expect(b.mesh.open).toBeFalsy();
    expect(Math.abs(b.measure.volume - exact.measure.volume) / exact.measure.volume).toBeLessThan(0.01);
    // A coarser mesh has fewer faces.
    const coarse = m.build(addFinish(addPart(newDoc("Can"), "cylinder", "c"), { type: "tessellate", part: "c", refs: [], size: 1 }, "t1")).bodies[0]!;
    expect(coarse.measure.faces).toBeLessThan(b.measure.faces);
  }, 120_000);
  it("lets Smooth and Reduce follow it, and Reduce follow a repair on an import", () => {
    const m = builder();
    const smoothed = addFinish(can(), { type: "smooth", part: "c", refs: [], size: 30 }, "s1");
    const soft = m.build(smoothed);
    expect(soft.failed).toEqual([]);
    expect(soft.bodies[0]!.measure.solids).toBe(1);
    const thinned = m.build(addFinish(smoothed, { type: "reduce", part: "c", refs: [], size: 50 }, "r1"));
    expect(thinned.failed).toEqual([]);
    expect(thinned.bodies[0]!.measure.solids).toBe(1);
    expect(thinned.bodies[0]!.measure.faces).toBeLessThan(soft.bodies[0]!.measure.faces * 0.7);
    // A ball cut in half with Split body, then thinned: Reduce reads the body as it stands.
    const late = addFinish(
      addSplit(imported(sphere), { part: "m", plane: "XY", offset: 10, keep: "back" }, "sp"),
      { type: "reduce", part: "m", refs: [], size: 50 },
      "r1",
    );
    const after = m.build(late);
    expect(after.failed).toEqual([]);
    expect(after.bodies[0]!.measure.solids).toBe(1);
  }, 180_000);
  it("says what is wrong: a body that is already a mesh, a size out of range", () => {
    const twice = addFinish(imported(sphere), { type: "tessellate", part: "m", refs: [], size: 0.1 }, "t1");
    expect(builder().build(twice).failed[0]?.[1]).toBe("This body is already a mesh.");
    expect([...build(addFinish(addPart(newDoc("Can"), "cylinder", "c"), { type: "tessellate", part: "c", refs: [], size: 0 }, "t1")).failed.values()]).toEqual([
      "Set how close the mesh keeps to the body between 0.01 mm and 5 mm",
    ]);
  }, 120_000);
});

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
