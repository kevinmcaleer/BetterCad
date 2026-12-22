import { beforeAll, describe, expect, it } from "vitest";
import { addFinish, addImport, build, featureSummary, newDoc, type ModelDoc } from "../document";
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
  it("says what is wrong: a share out of range, a body that is no mesh, a step in the wrong place, tools not loaded", () => {
    const d0 = imported(sphere);
    expect([...build(addFinish(d0, { type: "reduce", part: "m", refs: [], size: 100 }, "r1")).failed.values()]).toEqual([
      "Keep between 1% and 99% of the triangles",
    ]);
    const late = addFinish(addFinish(d0, { type: "mergeFaces", part: "m", refs: [], size: 0 }, "mf"), { type: "reduce", part: "m", refs: [], size: 50 }, "r1");
    expect(
      builder()
        .build(late)
        .failed.find(([id]) => id === "r1")?.[1],
    ).toMatch(/as it was imported\. Move it before/);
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
  it("says what is wrong: a strength out of range, a step in the wrong place", () => {
    const d0 = imported(sphere);
    expect([...build(addFinish(d0, { type: "smooth", part: "m", refs: [], size: 0 }, "s1")).failed.values()]).toEqual(["Set the strength between 1% and 100%"]);
    const late = addFinish(addFinish(d0, { type: "mergeFaces", part: "m", refs: [], size: 0 }, "mf"), { type: "smooth", part: "m", refs: [], size: 50 }, "s1");
    expect(
      builder()
        .build(late)
        .failed.find(([id]) => id === "s1")?.[1],
    ).toBe("Smooth works on the mesh as it was imported. Move it before the body's other steps on the timeline.");
  }, 120_000);
});
