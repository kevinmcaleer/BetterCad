import { describe, expect, it } from "vitest";
import { curvature } from "./curvature";

/** A ball of radius r as flat facets (no normals), or with its true normals when `normals`. */
function ball(r: number, bands: number, slices: number, normals = false) {
  const pos: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i <= bands; i++) {
    const t = (i / bands) * Math.PI;
    for (let j = 0; j <= slices; j++) {
      const p = (j / slices) * 2 * Math.PI;
      pos.push(r * Math.sin(t) * Math.cos(p), r * Math.sin(t) * Math.sin(p), r * Math.cos(t));
    }
  }
  const w = slices + 1;
  for (let i = 0; i < bands; i++)
    for (let j = 0; j < slices; j++) {
      const a = i * w + j;
      if (i > 0) idx.push(a, a + w, a + 1);
      if (i < bands - 1) idx.push(a + 1, a + w, a + w + 1);
    }
  const positions = Float32Array.from(pos);
  return { positions, indices: Uint32Array.from(idx), normals: normals ? positions.map((v) => v / r) : undefined };
}

/** A tube of radius r along Z with its true normals, open at both ends. */
function tube(r: number, height: number, slices: number) {
  const pos: number[] = [];
  const nor: number[] = [];
  const idx: number[] = [];
  for (let j = 0; j <= slices; j++) {
    const p = (j / slices) * 2 * Math.PI;
    for (const z of [0, height]) {
      pos.push(r * Math.cos(p), r * Math.sin(p), z);
      nor.push(Math.cos(p), Math.sin(p), 0);
    }
  }
  for (let j = 0; j < slices; j++) idx.push(j * 2, j * 2 + 2, j * 2 + 1, j * 2 + 1, j * 2 + 2, j * 2 + 3);
  return { positions: Float32Array.from(pos), indices: Uint32Array.from(idx), normals: Float32Array.from(nor) };
}

/** A 20 mm cube, two triangles a side, corners not shared between sides. */
function cube() {
  const p = [
    [-10, -10, 0],
    [10, -10, 0],
    [10, 10, 0],
    [-10, 10, 0],
    [-10, -10, 20],
    [10, -10, 20],
    [10, 10, 20],
    [-10, 10, 20],
  ];
  const quads = [
    [0, 3, 2, 1],
    [4, 5, 6, 7],
    [0, 1, 5, 4],
    [1, 2, 6, 5],
    [2, 3, 7, 6],
    [3, 0, 4, 7],
  ];
  const positions: number[] = [];
  for (const [a, c, d, e] of quads) for (const i of [a!, c!, d!, a!, d!, e!]) positions.push(...p[i]!);
  return { positions: Float32Array.from(positions), indices: Uint32Array.from({ length: positions.length / 3 }, (_v, i) => i) };
}

describe("curvature map (#902)", () => {
  it("reads a drawn ball's radius from its normals, whichever curvature is asked for", () => {
    const m = ball(8, 24, 48, true);
    for (const kind of ["largest", "mean", "gaussian"] as const) {
      const r = curvature(m, 2, kind);
      expect(r.tightest).toBeGreaterThan(7.6);
      expect(r.tightest).toBeLessThan(8.4);
      expect(r.area).toBe(0);
    }
  });

  it("flags the whole of a ball tighter than the radius asked for", () => {
    const m = ball(8, 24, 48, true);
    const r = curvature(m, 10);
    expect(r.area / r.whole).toBeGreaterThan(0.99);
    expect(r.areas).toHaveLength(1);
    expect(Math.max(...r.values)).toBeGreaterThan(0.45);
  });

  it("works out the normals of an imported mesh's flat facets", () => {
    const r = curvature(ball(8, 40, 80), 2);
    // Rougher than from true normals: within about a fifth.
    expect(r.tightest).toBeGreaterThan(6.4);
    expect(r.tightest).toBeLessThan(9.6);
    expect(r.area).toBe(0);
  });

  it("tells a tube's one curve from a ball's two", () => {
    const m = tube(5, 20, 48);
    expect(curvature(m, 2, "largest").tightest).toBeCloseTo(5, 0);
    // Half the curve of a ball of the same radius, on average.
    expect(curvature(m, 2, "mean").tightest).toBeCloseTo(10, 0);
    // Straight one way, so no Gaussian curvature at all.
    expect(curvature(m, 2, "gaussian").tightest).toBeGreaterThan(1000);
  });

  it("finds no curve on a box: its edges are edges", () => {
    const r = curvature(cube(), 2);
    expect(r.tightest).toBe(Infinity);
    expect(r.area).toBe(0);
    expect(r.whole).toBeCloseTo(2400, 6);
  });
});
