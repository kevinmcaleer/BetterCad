import { describe, expect, it } from "vitest";
import type { BodyMesh } from "../mesh";
import { continuity } from "./continuity";

/**
 * Two faces side by side along X, meeting on the line x = 0, each a strip of a tube round the Y axis: the left of
 * radius `r1`, the right of `r2` (0 for flat), with the right one tipped by `kink` degrees at the join.
 */
function strips(r1: number, r2: number, kink = 0, second = true): BodyMesh {
  const positions: number[] = [];
  const normals: number[] = [];
  const indices: number[] = [];
  const faceTris = [0];
  const faceVerts = [0];
  const steps = 8;
  const face = (r: number, side: -1 | 1, tip: number) => {
    const base = positions.length / 3;
    for (let i = 0; i <= steps; i++) {
      // Along the strip from the join outwards, 4 mm in all.
      const s = (i / steps) * 4 * side;
      let x = r ? r * Math.sin(s / r) : s;
      let z = r ? r * Math.cos(s / r) - r : 0;
      let nx = r ? Math.sin(s / r) : 0;
      let nz = r ? Math.cos(s / r) : 1;
      const c = Math.cos(tip);
      const k = Math.sin(tip);
      [x, z] = [x * c + z * k, -x * k + z * c];
      [nx, nz] = [nx * c + nz * k, -nx * k + nz * c];
      for (const y of [0, 5]) {
        positions.push(x, y, z);
        normals.push(nx, 0, nz);
      }
    }
    for (let i = 0; i < steps; i++) {
      const a = base + i * 2;
      indices.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
    }
    faceTris.push(indices.length / 3);
    faceVerts.push(positions.length / 3);
  };
  face(r1, -1, 0);
  if (second) face(r2, 1, (kink * Math.PI) / 180);
  return {
    positions: Float32Array.from(positions),
    normals: Float32Array.from(normals),
    indices: Uint32Array.from(indices),
    faceTris: Uint32Array.from(faceTris),
    faceVerts: Uint32Array.from(faceVerts),
    // One edge: the join, from y = 0 to y = 5.
    edgePositions: Float32Array.from([0, 0, 0, 0, 5, 0]),
    edgeSegs: Uint32Array.from([0, 1]),
    vertices: new Float32Array(),
    faceEdgeList: Uint32Array.from(second ? [0, 0] : [0]),
    faceEdgeStart: Uint32Array.from(second ? [0, 1, 2] : [0, 1]),
  };
}

describe("edge continuity (#905)", () => {
  it("rates two strips of the same tube as curvature: the curve carries across", () => {
    const r = continuity(strips(10, 10))!;
    expect(r.edges).toHaveLength(1);
    expect(r.edges[0]).toMatchObject({ rating: "curvature", length: 5 });
    expect(r.edges[0]!.angle).toBeLessThan(0.01);
  });

  it("rates a tube running into a flat as tangent: smooth, but the curve stops", () => {
    const r = continuity(strips(10, 0))!;
    expect(r.edges[0]!.rating).toBe("tangent");
    expect(r.edges[0]!.jump).toBeGreaterThan(0.9);
  });

  it("rates tubes of different radius as tangent until the limit lets them match", () => {
    expect(continuity(strips(10, 12))!.edges[0]!.rating).toBe("tangent");
    expect(continuity(strips(10, 12), { angle: 1, curvature: 0.25 })!.edges[0]!.rating).toBe("curvature");
  });

  it("rates a 5° kink as touching, with its angle, until the limit is raised past it", () => {
    const r = continuity(strips(10, 10, 5))!;
    expect(r.edges[0]!.rating).toBe("touching");
    expect(r.edges[0]!.angle).toBeCloseTo(5, 2);
    expect(continuity(strips(10, 10, 5), { angle: 6, curvature: 0.15 })!.edges[0]!.rating).not.toBe("touching");
  });

  it("rates an edge with a face on one side only as open", () => {
    const r = continuity(strips(10, 10, 0, false))!;
    expect(r.counts).toEqual({ open: 1, touching: 0, tangent: 0, curvature: 0 });
  });

  it("has nothing to say about a mesh without edges of its own", () => {
    const m = strips(10, 10);
    delete m.faceEdgeList;
    expect(continuity(m)).toBeNull();
  });
});
