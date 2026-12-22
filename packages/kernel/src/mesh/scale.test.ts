import { describe, expect, it } from "vitest";
import { scale } from "./scale";

/** A 1 x 2 x 3 box standing at (5, 5, 1) as two of its corners' triangles: enough to read its size back. */
const part = Float32Array.from([5, 5, 1, 6, 5, 1, 6, 7, 1, 5, 5, 1, 6, 7, 4, 5, 7, 4]);
const size = (t: Float32Array) => [0, 1, 2].map((k) => Math.max(...t.filter((_, i) => i % 3 === k)) - Math.min(...t.filter((_, i) => i % 3 === k)));

describe("Scale (#894)", () => {
  it("turns inches into millimetres: 25.4 times the size, still standing on the same spot", () => {
    const r = scale(part, 25.4);
    expect(size(r.triangles).map((v) => +v.toFixed(3))).toEqual([25.4, 50.8, 76.2]);
    expect(r.about).toEqual([5.5, 6, 1]);
    // The base stays at the height it was, and the middle of the base where it was.
    expect(Math.min(...r.triangles.filter((_, i) => i % 3 === 2))).toBeCloseTo(1, 5);
    expect((Math.min(...r.triangles.filter((_, i) => i % 3 === 0)) + Math.max(...r.triangles.filter((_, i) => i % 3 === 0))) / 2).toBeCloseTo(5.5, 4);
  });
  it("shrinks too, and leaves the mesh alone at 1 or a factor of nothing", () => {
    expect(size(scale(part, 0.5).triangles)).toEqual([0.5, 1, 1.5]);
    expect(scale(part, 1).triangles).toBe(part);
    expect(scale(part, 0).triangles).toBe(part);
  });
});
