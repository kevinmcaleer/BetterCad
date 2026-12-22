import { describe, expect, it } from "vitest";
import { checkMesh } from "../check/mesh";
import { weld } from "./weld";

/**
 * A 10 mm cube whose every face was saved on its own, each pulled `gap` mm in from the cube's corners along its own
 * plane: the faces almost meet, as in a file written by a careless exporter.
 */
function looseCube(gap: number): Float32Array {
  const out: number[] = [];
  const faces: [number, number, number][] = [
    [0, 1, 2],
    [1, 2, 0],
    [2, 0, 1],
  ];
  for (const [n, u, v] of faces)
    for (const side of [0, 10]) {
      const p = (a: number, b: number) => {
        const q = [0, 0, 0];
        q[n] = side;
        q[u] = a ? 10 - gap : gap;
        q[v] = b ? 10 - gap : gap;
        return q;
      };
      const quad = [p(0, 0), p(1, 0), p(1, 1), p(0, 1)];
      const order = side ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2];
      for (const i of order) out.push(...quad[i]!);
    }
  return Float32Array.from(out);
}

describe("Weld (#865)", () => {
  it("closes seams that almost meet, and moves no corner further than the distance", () => {
    const loose = looseCube(0.004);
    expect(checkMesh(loose)).toMatchObject({ closed: false, shells: 6 });
    const { triangles, moved, dropped } = weld(loose, 0.02);
    expect(dropped).toBe(0);
    expect(moved).toBeGreaterThan(0);
    expect(triangles.length).toBe(loose.length);
    expect(checkMesh(triangles)).toMatchObject({ closed: true, shells: 1, outward: true, problems: [] });
    let far = 0;
    for (let i = 0; i < loose.length; i += 3)
      far = Math.max(far, Math.hypot(triangles[i]! - loose[i]!, triangles[i + 1]! - loose[i + 1]!, triangles[i + 2]! - loose[i + 2]!));
    expect(far).toBeLessThanOrEqual(0.02);
  });
  it("leaves seams wider than the distance alone", () => {
    const loose = looseCube(0.5);
    const { triangles, moved } = weld(loose, 0.02);
    expect(moved).toBe(0);
    expect(triangles).toEqual(loose);
  });
  it("leaves out a triangle that welding flattens to nothing", () => {
    const sliver = Float32Array.from([0, 0, 0, 10, 0, 0, 10, 0.001, 0, 0, 0, 0, 10, 0.001, 0, 0, 10, 0]);
    const r = weld(sliver, 0.01);
    expect(r.dropped).toBe(1);
    expect(r.triangles.length).toBe(9);
  });
  it("does nothing at a distance of 0", () => {
    const loose = looseCube(0.004);
    expect(weld(loose, 0).triangles).toBe(loose);
  });
});
