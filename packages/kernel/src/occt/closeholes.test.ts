import { beforeAll, describe, expect, it } from "vitest";
import { loadOCCT, type OC } from "./oc";
import { box, elements, measure } from "./shapes";
import { meshSolid } from "./imports";
import { closeHoles, isSurface, openEdges, removeLoose, withoutFaces } from "./surfaces";

let oc: OC;
beforeAll(async () => {
  oc = await loadOCCT();
}, 60_000);

/** A 10 mm cube as loose triangles, wound outwards, without the triangles numbered in `skip`. */
function cube(skip: number[] = []): Float32Array {
  const c = (i: number) => [i & 1 ? 10 : 0, i & 2 ? 10 : 0, i & 4 ? 10 : 0];
  const quads = [
    [0, 2, 3, 1],
    [4, 5, 7, 6],
    [0, 1, 5, 4],
    [2, 6, 7, 3],
    [0, 4, 6, 2],
    [1, 3, 7, 5],
  ];
  const tris = quads.flatMap(([a, b, d, e]) => [
    [a!, b!, d!],
    [a!, d!, e!],
  ]);
  return Float32Array.from(tris.filter((_t, i) => !skip.includes(i)).flatMap((t) => t.flatMap(c)));
}

describe("Close holes (#864)", () => {
  it("closes a box with its lid off back into a solid of the same volume", () => {
    const open = withoutFaces(oc, box(oc, { x: 20, y: 10, z: 5 }), [5]);
    expect(isSurface(oc, open)).toBe(true);
    const r = closeHoles(oc, open);
    expect(r).toMatchObject({ filled: 1, left: 0 });
    expect(elements(oc, r.shape, "solid")).toHaveLength(1);
    expect(measure(oc, r.shape).volume).toBeCloseTo(1000, 3);
  });
  it("closes an imported mesh with two triangles missing", () => {
    const m = meshSolid(oc, cube([2, 3]));
    expect(m.open).toBe(true);
    const r = closeHoles(oc, m.shape);
    expect(r).toMatchObject({ filled: 1, left: 0 });
    expect(elements(oc, r.shape, "solid")).toHaveLength(1);
    expect(measure(oc, r.shape).volume).toBeCloseTo(1000, 3);
  });
  it("fills a hole that is not flat with a fan of triangles", () => {
    // One triangle off each of two faces that share an edge: the rim bends round the corner.
    const m = meshSolid(oc, cube([1, 4]));
    const r = closeHoles(oc, m.shape);
    expect(r.left).toBe(0);
    expect(openEdges(oc, r.shape)).toHaveLength(0);
    expect(elements(oc, r.shape, "solid")).toHaveLength(1);
  });
  it("closes only the holes no bigger than the size given, and says how many it left", () => {
    // The bottom is missing (14.1 mm across) and the top is four triangles round its middle with one missing (11.2 mm).
    const top = [
      [0, 0],
      [10, 0],
      [10, 10],
      [0, 10],
    ];
    const lid = [1, 2, 3].flatMap((i) => [...top[i]!, 10, ...top[(i + 1) % 4]!, 10, 5, 5, 10]);
    const m = meshSolid(oc, Float32Array.from([...cube([0, 1, 2, 3]), ...lid]));
    const r = closeHoles(oc, m.shape, 12);
    expect(r).toMatchObject({ filled: 1, left: 1 });
    expect(isSurface(oc, r.shape)).toBe(true);
    expect(closeHoles(oc, m.shape)).toMatchObject({ filled: 2, left: 0 });
    expect(() => closeHoles(oc, m.shape, 1)).toThrow(/No hole here is 1 mm across or less\. The smallest is 11\.18 mm/);
  });
  it("turns away a solid, which has no holes", () => {
    expect(() => closeHoles(oc, box(oc, { x: 10, y: 10, z: 10 }))).toThrow(/already a closed solid/);
  });
});

describe("Remove loose bits (#865)", () => {
  /** The cube with a speck of a tetrahedron 0.1 mm across floating beside it. */
  const speck = (at: number, size = 0.1) => {
    const p = [
      [at, 0, 0],
      [at + size, 0, 0],
      [at, size, 0],
      [at, 0, size],
    ];
    return [
      [0, 2, 1],
      [0, 1, 3],
      [1, 2, 3],
      [0, 3, 2],
    ].flatMap((t) => t.flatMap((i) => p[i]!));
  };
  it("takes a speck away from an imported mesh, which then is a solid", () => {
    const m = meshSolid(oc, Float32Array.from([...cube(), ...speck(20)]));
    expect(m.open).toBe(true);
    const r = removeLoose(oc, m.shape);
    expect(r.removed).toBe(1);
    expect(elements(oc, r.shape, "solid")).toHaveLength(1);
    expect(measure(oc, r.shape).volume).toBeCloseTo(1000, 3);
  });
  it("leaves a second piece that is not small, and says so", () => {
    const m = meshSolid(oc, Float32Array.from([...cube(), ...speck(20, 5)]));
    expect(() => removeLoose(oc, m.shape)).toThrow(/No separate piece here is under 0\.\d+ mm across\./);
    expect(removeLoose(oc, m.shape, 9).removed).toBe(1);
  });
  it("turns away a body that is one piece", () => {
    expect(() => removeLoose(oc, box(oc, { x: 10, y: 10, z: 10 }))).toThrow(/one piece/);
  });
});
