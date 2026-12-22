import { describe, expect, it } from "vitest";
import { passesFor, smooth } from "./smooth";

/** A ball of radius 10 as triangles, each corner pushed in or out by up to `bump` mm; `open` leaves the top cap off. */
function ball(bump: number, open = false): Float32Array {
  const [rows, cols] = [16, 24];
  const p = (i: number, j: number) => {
    const [a, b] = [(i / rows) * Math.PI, ((j % cols) / cols) * 2 * Math.PI];
    const pole = i === 0 || i === rows;
    const r = 10 + (pole ? 0 : bump * Math.sin(i * 12.9898 + (j % cols) * 78.233));
    return [r * Math.sin(a) * Math.cos(b), r * Math.sin(a) * Math.sin(b), r * Math.cos(a)];
  };
  const out: number[] = [];
  for (let i = open ? 3 : 0; i < rows; i++)
    for (let j = 0; j < cols; j++) {
      if (i > 0) out.push(...p(i, j), ...p(i + 1, j), ...p(i, j + 1));
      if (i < rows - 1) out.push(...p(i, j + 1), ...p(i + 1, j), ...p(i + 1, j + 1));
    }
  return Float32Array.from(out);
}

/** The volume a closed skin holds, and how far its corners' distances from the middle spread. */
function measure(t: Float32Array): { volume: number; spread: number } {
  let volume = 0;
  for (let i = 0; i < t.length; i += 9)
    volume +=
      (t[i]! * (t[i + 4]! * t[i + 8]! - t[i + 5]! * t[i + 7]!) -
        t[i + 1]! * (t[i + 3]! * t[i + 8]! - t[i + 5]! * t[i + 6]!) +
        t[i + 2]! * (t[i + 3]! * t[i + 7]! - t[i + 4]! * t[i + 6]!)) /
      6;
  const r: number[] = [];
  for (let i = 0; i < t.length; i += 3) r.push(Math.hypot(t[i]!, t[i + 1]!, t[i + 2]!));
  const mean = r.reduce((a, b) => a + b, 0) / r.length;
  return { volume: Math.abs(volume), spread: Math.sqrt(r.reduce((a, b) => a + (b - mean) ** 2, 0) / r.length) };
}

describe("Smooth (#890)", () => {
  it("evens out a bumpy ball without shrinking it", () => {
    const rough = ball(0.4);
    const before = measure(rough);
    const { triangles, moved } = smooth(rough, 50);
    const after = measure(triangles);
    expect(triangles.length).toBe(rough.length);
    expect(after.spread).toBeLessThan(before.spread * 0.5);
    expect(Math.abs(after.volume - before.volume) / before.volume).toBeLessThan(0.02);
    expect(moved).toBeGreaterThan(0.1);
    expect(moved).toBeLessThan(1);
  });
  it("goes further at a higher strength", () => {
    const rough = ball(0.4);
    expect(measure(smooth(rough, 100).triangles).spread).toBeLessThan(measure(smooth(rough, 10).triangles).spread);
    expect([1, 10, 14, 50, 100].map(passesFor)).toEqual([1, 1, 1, 5, 10]);
  });
  it("leaves the corners on an open edge where they are", () => {
    const rough = ball(0.4, true);
    const { triangles } = smooth(rough, 100);
    // The rim is the first ring of the open ball: the first corner of the first triangle is on it.
    expect([...triangles.slice(0, 3)]).toEqual([...rough.slice(0, 3)]);
    expect(triangles).not.toEqual(rough);
  });
  it("leaves a flat sheet flat", () => {
    const sheet = Float32Array.from([0, 0, 0, 10, 0, 0, 10, 10, 0, 0, 0, 0, 10, 10, 0, 0, 10, 0]);
    expect(smooth(sheet, 100)).toEqual({ triangles: sheet, moved: 0 });
  });
});
