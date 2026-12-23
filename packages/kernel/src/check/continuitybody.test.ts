import { beforeAll, describe, expect, it } from "vitest";
import { addFinish, addPart, addSurface, newDoc } from "../document";
import { loadOCCT, type OC } from "../occt/oc";
import { ModelBuilder } from "../occt/model";
import { continuity } from "./continuity";

let oc: OC;
beforeAll(async () => {
  oc = await loadOCCT();
}, 60_000);

describe("edge continuity on drawn bodies (#905)", () => {
  it("rates every edge of a cube as touching at 90°", () => {
    const r = continuity(new ModelBuilder(oc).build(addPart(newDoc(), "box", "b")).bodies[0]!.mesh)!;
    expect(r.counts).toEqual({ open: 0, touching: 12, tangent: 0, curvature: 0 });
    for (const e of r.edges) expect(e.angle).toBeCloseTo(90, 3);
  });

  it("rates the edges of a rounded cube as tangent: fillets meet flats smoothly but curve differently", () => {
    const doc = addFinish(addPart(newDoc(), "box", "b"), { type: "fillet", part: "b", refs: [...Array(12).keys()], size: 2 }, "f1");
    const r = continuity(new ModelBuilder(oc).build(doc).bodies[0]!.mesh)!;
    // 24 edges where a fillet meets a flat, 24 where it meets a corner's ball.
    expect(r.counts).toEqual({ open: 0, touching: 0, tangent: 48, curvature: 0 });
    for (const e of r.edges) expect(e.angle).toBeLessThan(0.5);
  });

  it("rates a cylinder's two rims as touching, and leaves seams out", () => {
    const ball = continuity(new ModelBuilder(oc).build(addPart(newDoc(), "sphere", "s")).bodies[0]!.mesh)!;
    expect(ball.edges).toEqual([]);
    const tube = continuity(new ModelBuilder(oc).build(addPart(newDoc(), "cylinder", "c")).bodies[0]!.mesh)!;
    expect(tube.counts).toEqual({ open: 0, touching: 2, tangent: 0, curvature: 0 });
    for (const e of tube.edges) expect(e.angle).toBeCloseTo(90, 3);
  });

  it("rates the rim of a box with its top taken off as open, and the lid's four edges too", () => {
    const doc = addSurface(addPart(newDoc(), "box", "b"), { part: "b", refs: [5], distance: 0, how: "unstitch" }, "u1", "lid");
    const r = new ModelBuilder(oc).build(doc);
    expect(r.failed).toEqual([]);
    expect(continuity(r.bodies.find((b) => b.id === "b")!.mesh)!.counts).toEqual({ open: 4, touching: 8, tangent: 0, curvature: 0 });
    expect(continuity(r.bodies.find((b) => b.id === "lid")!.mesh)!.counts).toEqual({ open: 4, touching: 0, tangent: 0, curvature: 0 });
  });
});
