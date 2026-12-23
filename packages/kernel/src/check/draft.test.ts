import { describe, expect, it } from "vitest";
import { overhangs } from "../print/checks";
import { draft } from "./draft";

/** A frustum on the floor: a square of `base` mm, tapering to `top` mm at `height`, each side two triangles. */
function frustum(base: number, top: number, height: number) {
  const b = base / 2;
  const t = top / 2;
  const p = [
    [-b, -b, 0],
    [b, -b, 0],
    [b, b, 0],
    [-b, b, 0],
    [-t, -t, height],
    [t, -t, height],
    [t, t, height],
    [-t, t, height],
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

describe("draft analysis (#903)", () => {
  it("flags the walls of a straight box and nothing on its ends", () => {
    const r = draft(frustum(20, 20, 10), [0, 0, 1], 3);
    // Four walls of 20 by 10 mm, dead along the pull.
    expect(r.area).toBeCloseTo(800, 6);
    expect(r.whole).toBeCloseTo(1600, 6);
    expect(r.least).toBeCloseTo(0, 6);
    expect(Math.max(...r.values)).toBeCloseTo(1, 6);
  });

  it("passes walls with more draft than the limit, and fails them when the limit is raised past it", () => {
    // Walls that lean in 1 mm over 10 mm: 5.71° of draft.
    const m = frustum(20, 18, 10);
    const at3 = draft(m, [0, 0, 1], 3);
    expect(at3.areas).toHaveLength(0);
    expect(at3.least).toBeCloseTo(5.7106, 3);
    const at6 = draft(m, [0, 0, 1], 6);
    expect(at6.areas).toHaveLength(1);
    expect(at6.area).toBeGreaterThan(700);
    // Tinted lightly: the wall is only just under the limit.
    expect(Math.max(...at6.values)).toBeLessThan(0.5);
  });

  it("does not care which way the pull points, and takes any length of direction", () => {
    const m = frustum(20, 20, 10);
    expect(draft(m, [0, 0, -5], 3).area).toBeCloseTo(draft(m, [0, 0, 1], 3).area, 6);
    // Pulled sideways, the ends and two walls run along the pull.
    expect(draft(m, [1, 0, 0], 3).area).toBeCloseTo(400 + 400 + 200 + 200, 6);
    expect(draft(m, [0, 0, 0], 3).area).toBe(0);
  });

  it("agrees with the overhang check on a face that leans out", () => {
    // Upside down, the frustum's walls lean out by 5.71° from upright: an overhang past 5° but not past 6°, and
    // short of draft at 6° but not at 5°.
    const m = frustum(18, 20, 10);
    // The floor of it, 324 mm², faces straight down and is an overhang either way; the walls come and go.
    expect(overhangs(m, 5, -1).area).toBeGreaterThan(324 + 700);
    expect(overhangs(m, 6, -1).area).toBeCloseTo(324, 6);
    expect(draft(m, [0, 0, 1], 5).areas).toHaveLength(0);
    expect(draft(m, [0, 0, 1], 6).areas.length).toBeGreaterThan(0);
  });
});
