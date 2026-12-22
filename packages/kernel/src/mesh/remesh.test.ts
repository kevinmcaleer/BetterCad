import { describe, expect, it } from "vitest";
import { checkMesh } from "../check/mesh";
import { remesh, remeshCount } from "./remesh";

/** A box from the origin as 12 triangles: long thin ones when it is a long thin box. */
function box(x: number, y: number, z: number, open = false): Float32Array {
  const c = (i: number) => [i & 1 ? x : 0, i & 2 ? y : 0, i & 4 ? z : 0];
  const quads = [
    [0, 2, 3, 1],
    [4, 5, 7, 6],
    [0, 1, 5, 4],
    [2, 6, 7, 3],
    [0, 4, 6, 2],
    [1, 3, 7, 5],
  ];
  const out: number[] = [];
  for (const q of open ? quads.filter((_, i) => i !== 1) : quads) for (const i of [0, 1, 2, 0, 2, 3]) out.push(...c(q[i]!));
  return Float32Array.from(out);
}

/** A ball of radius 10 as triangles: long thin ones near its poles. */
function ball(): Float32Array {
  const [rows, cols] = [8, 32];
  const p = (i: number, j: number) => {
    const [a, b] = [(i / rows) * Math.PI, ((j % cols) / cols) * 2 * Math.PI];
    return [10 * Math.sin(a) * Math.cos(b), 10 * Math.sin(a) * Math.sin(b), 10 * Math.cos(a)].map((v) => Math.round(v * 1e4) / 1e4);
  };
  const out: number[] = [];
  for (let i = 0; i < rows; i++)
    for (let j = 0; j < cols; j++) {
      if (i > 0) out.push(...p(i, j), ...p(i + 1, j), ...p(i, j + 1));
      if (i < rows - 1) out.push(...p(i, j + 1), ...p(i + 1, j), ...p(i + 1, j + 1));
    }
  return Float32Array.from(out);
}

/** Every edge's length, and the worst triangle's shape: 1 for an even triangle, near 0 for a sliver. */
function shape(t: Float32Array): { shortest: number; longest: number; worst: number } {
  let [shortest, longest, worst] = [Infinity, 0, 1];
  for (let i = 0; i < t.length; i += 9) {
    const l = [0, 1, 2].map((j) => {
      const [a, b] = [i + j * 3, i + ((j + 1) % 3) * 3];
      return Math.hypot(t[a]! - t[b]!, t[a + 1]! - t[b + 1]!, t[a + 2]! - t[b + 2]!);
    });
    shortest = Math.min(shortest, ...l);
    longest = Math.max(longest, ...l);
    const s = (l[0]! + l[1]! + l[2]!) / 2;
    const area = Math.sqrt(Math.max(0, s * (s - l[0]!) * (s - l[1]!) * (s - l[2]!)));
    worst = Math.min(worst, (4 * Math.sqrt(3) * area) / (l[0]! ** 2 + l[1]! ** 2 + l[2]! ** 2));
  }
  return { shortest, longest, worst };
}

describe("Remesh (#889)", () => {
  it("rebuilds a long thin box in even triangles, the same box to the last corner", () => {
    const thin = box(40, 4, 4);
    expect(shape(thin).longest).toBeGreaterThan(40);
    const r = remesh(thin, 2);
    expect(r.sharp).toBe(12);
    const after = shape(r.triangles);
    expect(after.longest).toBeLessThanOrEqual((2 * 4) / 3 + 1e-6);
    expect(after.worst).toBeGreaterThan(0.3);
    expect(r.triangles.length / 9).toBeGreaterThan(200);
    const check = checkMesh(r.triangles);
    expect(check).toMatchObject({ closed: true, oriented: true, outward: true, shells: 1, problems: [] });
    // Sharp edges keep their line and flat faces stay flat, so the volume is the box's own.
    expect(check.volume).toBeCloseTo(640, 3);
    for (let i = 0; i < r.triangles.length; i += 3) {
      const [x, y, z] = [r.triangles[i]!, r.triangles[i + 1]!, r.triangles[i + 2]!];
      const on = [x, x - 40, y, y - 4, z, z - 4].some((d) => Math.abs(d) < 1e-4);
      expect(on).toBe(true);
    }
  });
  it("makes a ball's triangles even without changing its size much", () => {
    const b = ball();
    const before = checkMesh(b);
    const r = remesh(b, 2, 30);
    const after = shape(r.triangles);
    expect(after.longest).toBeLessThan(3.2);
    expect(after.shortest).toBeGreaterThan(0.8);
    expect(after.worst).toBeGreaterThan(shape(b).worst);
    const check = checkMesh(r.triangles);
    expect(check).toMatchObject({ closed: true, oriented: true, outward: true, shells: 1, problems: [] });
    expect(Math.abs(check.volume - before.volume) / before.volume).toBeLessThan(0.05);
  });
  it("coarsens as well as refines: a longer edge gives fewer triangles", () => {
    const fine = remesh(ball(), 1).triangles;
    const coarse = remesh(fine, 3).triangles;
    expect(coarse.length).toBeLessThan(fine.length / 3);
    expect(checkMesh(coarse)).toMatchObject({ closed: true, oriented: true, shells: 1 });
  });
  it("keeps an open rim where it is", () => {
    const r = remesh(box(10, 10, 10, true), 2);
    const check = checkMesh(r.triangles);
    expect(check.closed).toBe(false);
    expect(check.oriented).toBe(true);
    // Every corner at the open top is still on the square's outline.
    for (let i = 0; i < r.triangles.length; i += 3) {
      const [x, y, z] = [r.triangles[i]!, r.triangles[i + 1]!, r.triangles[i + 2]!];
      if (Math.abs(z - 10) < 1e-6) expect([x, x - 10, y, y - 10].some((d) => Math.abs(d) < 1e-4)).toBe(true);
    }
  });
  it("guesses the count beforehand, and leaves the mesh alone for a length of nothing", () => {
    const b = box(40, 4, 4);
    const made = remesh(b, 2).triangles.length / 9;
    const guess = remeshCount(b, 2);
    expect(guess / made).toBeGreaterThan(0.5);
    expect(guess / made).toBeLessThan(2);
    expect(remesh(b, 0).triangles).toBe(b);
  });
});
