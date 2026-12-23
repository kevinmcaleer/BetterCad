import { describe, expect, it } from "vitest";
import type { BodyMesh } from "@bettercad/kernel";
import { growFaces } from "./grow";

/** A mesh drawn one face to a triangle, each with corners of its own, as an imported mesh's curved parts are. */
function meshOf(tris: number[][]): BodyMesh {
  const n = tris.length;
  return {
    positions: Float32Array.from(tris.flat()),
    normals: new Float32Array(n * 9),
    indices: Uint32Array.from({ length: n * 3 }, (_v, i) => i),
    faceTris: Uint32Array.from({ length: n + 1 }, (_v, i) => i),
    faceVerts: Uint32Array.from({ length: n + 1 }, (_v, i) => i * 3),
    edgePositions: new Float32Array(0),
    edgeSegs: new Uint32Array(1),
    vertices: new Float32Array(0),
  };
}

/** A 10 mm cube, two triangles a side, with a second cube well away from it. */
function cube(at = 0): number[][] {
  const c = (i: number) => [at + (i & 1 ? 10 : 0), i & 2 ? 10 : 0, i & 4 ? 10 : 0];
  return [
    [0, 2, 3, 1],
    [4, 5, 7, 6],
    [0, 1, 5, 4],
    [2, 6, 7, 3],
    [0, 4, 6, 2],
    [1, 3, 7, 5],
  ].flatMap(([a, b, d, e]) => [
    [...c(a!), ...c(b!), ...c(d!)],
    [...c(a!), ...c(d!), ...c(e!)],
  ]);
}

describe("growFaces (#857)", () => {
  const mesh = meshOf([...cube(), ...cube(50)]);

  it("takes in the faces joined by a turn within the angle, and stops at a sharper one", () => {
    // The other half of the cube's side is flat with the one picked; the sides round it turn by 90°.
    expect(growFaces(mesh, [0], 30).sort((a, b) => a - b)).toEqual([0, 1]);
    expect(growFaces(mesh, [0], 89).sort((a, b) => a - b)).toEqual([0, 1]);
  });

  it("goes round a whole body at a wide angle, and never jumps to one that does not touch", () => {
    expect(growFaces(mesh, [0], 90).sort((a, b) => a - b)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
    expect(growFaces(mesh, [12], 180)).toHaveLength(12);
  });

  it("keeps what was picked, in order, and ignores a face that is not there", () => {
    expect(growFaces(mesh, [5, 99, 5], 0).slice(0, 1)).toEqual([5]);
    expect(growFaces(mesh, [], 90)).toEqual([]);
  });
});
