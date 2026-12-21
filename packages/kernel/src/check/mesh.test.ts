import { describe, expect, it } from "vitest";
import { checkMesh, type MeshProblemKind } from "./mesh";

/** A box as triangle soup: 12 triangles, each with its own three corners, wound to face outwards. */
function boxSoup(x = 10, y = 10, z = 10, at: [number, number, number] = [0, 0, 0]): number[] {
  const c = (i: number) => [at[0] + (i & 1 ? x : 0), at[1] + (i & 2 ? y : 0), at[2] + (i & 4 ? z : 0)];
  const quads = [
    [0, 2, 3, 1], // bottom
    [4, 5, 7, 6], // top
    [0, 1, 5, 4], // front
    [2, 6, 7, 3], // back
    [0, 4, 6, 2], // left
    [1, 3, 7, 5], // right
  ];
  return quads.flatMap(([a, b, d, e]) => [a!, b!, d!, a!, d!, e!].flatMap(c));
}
/** The same soup with triangle `t` wound the other way. */
const flip = (soup: number[], t: number) => {
  const s = [...soup];
  for (let k = 0; k < 3; k++) [s[t * 9 + 3 + k], s[t * 9 + 6 + k]] = [s[t * 9 + 6 + k]!, s[t * 9 + 3 + k]!];
  return s;
};
const without = (soup: number[], ...ts: number[]) => soup.filter((_v, i) => !ts.includes(Math.floor(i / 9)));
const kinds = (soup: number[]) => checkMesh(soup).problems.map((p) => [p.kind, p.count] as [MeshProblemKind, number]);

describe("mesh checks (#859)", () => {
  it("finds nothing wrong with a sound box, and measures it", () => {
    const r = checkMesh(boxSoup());
    expect(r).toMatchObject({ triangles: 12, shells: 1, closed: true, oriented: true, outward: true, problems: [] });
    expect(r.volume).toBeCloseTo(1000, 6);
  });
  it("reads an indexed mesh the same way", () => {
    const soup = boxSoup();
    const indices = Uint32Array.from({ length: 36 }, (_v, i) => i);
    expect(checkMesh(Float32Array.from(soup), indices)).toMatchObject({ closed: true, outward: true, problems: [] });
  });
  it("finds a hole, with its rim", () => {
    // The top's two triangles gone: one hole, four edges, 40 mm round.
    const r = checkMesh(without(boxSoup(), 2, 3));
    expect(r).toMatchObject({ closed: false, oriented: true, outward: false, volume: 0 });
    expect(r.problems).toHaveLength(1);
    const hole = r.problems[0]!;
    expect(hole).toMatchObject({ kind: "hole", count: 1 });
    expect(hole.groups[0]).toMatchObject({ count: 4, box: { min: [0, 0, 10], max: [10, 10, 10] } });
    expect(hole.groups[0]!.length).toBeCloseTo(40, 6);
    expect(hole.groups[0]!.segs).toHaveLength(24);
  });
  it("counts two holes apart as two", () => {
    const r = checkMesh(without(boxSoup(), 0, 1, 2, 3));
    expect(r.problems[0]).toMatchObject({ kind: "hole", count: 2 });
  });
  it("finds flipped faces, and still measures the box", () => {
    const r = checkMesh(flip(flip(boxSoup(), 4), 9));
    expect(r).toMatchObject({ closed: true, oriented: false, outward: true });
    expect(r.volume).toBeCloseTo(1000, 6);
    expect(r.problems).toEqual([expect.objectContaining({ kind: "flipped", count: 2 })]);
    expect(r.problems[0]!.groups.map((g) => g.tris)).toEqual([[4], [9]]);
  });
  it("finds a box that is inside out", () => {
    let soup = boxSoup();
    for (let t = 0; t < 12; t++) soup = flip(soup, t);
    const r = checkMesh(soup);
    expect(r).toMatchObject({ closed: true, oriented: true, outward: false });
    expect(r.problems).toEqual([expect.objectContaining({ kind: "insideOut", count: 1 })]);
  });
  it("lets a hollow inside a body be", () => {
    let hollow = boxSoup(4, 4, 4, [3, 3, 3]);
    for (let t = 0; t < 12; t++) hollow = flip(hollow, t);
    const r = checkMesh([...boxSoup(), ...hollow]);
    expect(r).toMatchObject({ shells: 2, closed: true, outward: true, problems: [] });
    expect(r.volume).toBeCloseTo(1000 - 64, 6);
  });
  it("finds an edge shared by too many faces", () => {
    // Two boxes that share one upright edge.
    const r = checkMesh([...boxSoup(), ...boxSoup(10, 10, 10, [10, 10, 0])]);
    expect(r.closed).toBe(false);
    expect(r.problems).toEqual([expect.objectContaining({ kind: "manyEdge", count: 1 })]);
    expect(r.problems[0]!.groups[0]!.length).toBeCloseTo(10, 6);
  });
  it("finds a pinched corner", () => {
    // Two boxes that touch at one corner only.
    const r = checkMesh([...boxSoup(), ...boxSoup(10, 10, 10, [10, 10, 10])]);
    expect(r).toMatchObject({ closed: true, shells: 2 });
    expect(r.problems).toEqual([expect.objectContaining({ kind: "pinch", count: 1 })]);
    expect(r.problems[0]!.groups[0]!.points).toEqual([10, 10, 10]);
  });
  it("finds slivers and duplicates without calling them holes", () => {
    const soup = boxSoup();
    const sliver = [0, 0, 0, 5, 0, 0, 10, 0, 0];
    const again = soup.slice(0, 9);
    expect(kinds([...soup, ...sliver, ...again])).toEqual([
      ["sliver", 1],
      ["duplicate", 1],
    ]);
    expect(checkMesh([...soup, ...sliver, ...again]).closed).toBe(true);
  });
  it("finds loose bits beside the part", () => {
    const r = checkMesh([...boxSoup(100, 100, 100), ...boxSoup(1, 1, 1, [150, 0, 0])]);
    expect(r.problems).toEqual([expect.objectContaining({ kind: "loose", count: 1 })]);
    expect(r.problems[0]!.groups[0]!.count).toBe(12);
  });
  it("gives the same list in the same order every time, and copes with nothing", () => {
    const soup = flip(without(boxSoup(), 2), 6);
    expect(checkMesh(soup)).toEqual(checkMesh(soup));
    expect(checkMesh([])).toMatchObject({ triangles: 0, closed: false, problems: [] });
  });
  it("checks 200,000 triangles quickly", () => {
    // A grid of small boxes, apart from each other.
    const soup: number[] = [];
    for (let i = 0; i < 16667; i++) soup.push(...boxSoup(1, 1, 1, [(i % 130) * 2, Math.floor(i / 130) * 2, 0]));
    const t0 = performance.now();
    const r = checkMesh(Float32Array.from(soup), undefined, { loose: 0 });
    expect(r).toMatchObject({ closed: true, oriented: true, problems: [] });
    expect(performance.now() - t0).toBeLessThan(3000);
  });
});
