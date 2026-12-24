import { describe, expect, it } from "vitest";
import type { ProfileSeg, ProfileShape } from "./extrude";
import { offsetLoop, thinLines, thinProfiles, THIN_TOO_THICK } from "./thin";

const square = (s: number, ccw = true): ProfileSeg[] => {
  const p: [number, number][] = [
    [0, 0],
    [s, 0],
    [s, s],
    [0, s],
  ];
  const q = ccw ? p : [...p].reverse();
  return q.map((a, i) => ({ kind: "line", a, b: q[(i + 1) % 4]!, id: `l${i}` }));
};
const shape = (outer: ProfileSeg[], holes: ProfileSeg[][] = []): ProfileShape => ({ outer, holes, area: 0 });

describe("Thin extrude walls (#1061)", () => {
  it("moves a square out or in with sharp corners, whichever way it runs", () => {
    for (const ccw of [true, false]) {
      const out = offsetLoop(square(10, ccw), 2) as ProfileSeg[];
      const xs = out.flatMap((g) => (g.kind === "line" ? [g.a[0], g.b[0]] : []));
      expect(Math.min(...xs)).toBeCloseTo(-2);
      expect(Math.max(...xs)).toBeCloseTo(12);
      const inn = offsetLoop(square(10, ccw), -2) as ProfileSeg[];
      const ys = inn.flatMap((g) => (g.kind === "line" ? [g.a[1], g.b[1]] : []));
      expect(Math.min(...ys)).toBeCloseTo(2);
      expect(Math.max(...ys)).toBeCloseTo(8);
    }
  });

  it("makes a wall inside, outside or half each way", () => {
    const area = (side: "inside" | "outside" | "centre") => (thinProfiles([shape(square(10))], { thickness: 2, side }) as ProfileShape[])[0]!.area;
    expect(area("inside")).toBeCloseTo(100 - 36);
    expect(area("outside")).toBeCloseTo(196 - 100);
    expect(area("centre")).toBeCloseTo(144 - 64);
  });

  it("walls a hole too, as a ring of its own", () => {
    const hole: ProfileSeg[] = [{ kind: "circle", c: [10, 10], r: 3 }];
    const walls = thinProfiles([shape(square(20), [hole])], { thickness: 1, side: "inside" }) as ProfileShape[];
    expect(walls).toHaveLength(2);
    const ring = walls[1]!;
    expect(ring.outer[0]).toMatchObject({ kind: "circle", r: 4 });
    expect(ring.holes[0]![0]).toMatchObject({ kind: "circle", r: 3 });
  });

  it("keeps arcs round their centres", () => {
    // A slot: two lines and two half circles of radius 5.
    const slot: ProfileSeg[] = [
      { kind: "line", a: [0, 0], b: [20, 0] },
      { kind: "arc", a: [20, 0], m: [25, 5], b: [20, 10] },
      { kind: "line", a: [20, 10], b: [0, 10] },
      { kind: "arc", a: [0, 10], m: [-5, 5], b: [0, 0] },
    ];
    const out = offsetLoop(slot, 1) as ProfileSeg[];
    expect(out[1]).toMatchObject({ kind: "arc", m: [26, 5] });
    const inn = offsetLoop(slot, -1) as ProfileSeg[];
    expect(inn[0]).toMatchObject({ kind: "line", a: [0, 1], b: [20, 1] });
    expect((inn[1] as { m: number[] }).m[0]).toBeCloseTo(24);
  });

  it("says when the wall is too thick for the shape", () => {
    expect(thinProfiles([shape(square(10))], { thickness: 6, side: "inside" })).toBe(THIN_TOO_THICK);
    expect(thinProfiles([shape(square(10))], { thickness: 6, side: "outside" })).not.toBe(THIN_TOO_THICK);
  });

  it("makes a wall along open lines, on either side or centred, with square ends", () => {
    // An L: 10 mm along x, then 10 mm up.
    const l: ProfileSeg[] = [
      { kind: "line", a: [0, 0], b: [10, 0] },
      { kind: "line", a: [10, 0], b: [10, 10] },
    ];
    const area = (side: "inside" | "outside" | "centre") => (thinLines(l, { thickness: 1, side }) as ProfileShape[])[0]!.area;
    // Left of the run is inside the L's corner (9 + 10), right is outside it (10 + 11).
    expect(area("inside")).toBeCloseTo(19);
    expect(area("outside")).toBeCloseTo(21);
    expect(area("centre")).toBeCloseTo(20);
  });

  it("walls an open arc, bigger on its outside than its inside", () => {
    // A quarter circle of radius 10, anticlockwise from (10, 0) to (0, 10): its left is towards the centre.
    const arc: ProfileSeg[] = [{ kind: "arc", a: [10, 0], m: [Math.SQRT1_2 * 10, Math.SQRT1_2 * 10], b: [0, 10] }];
    const inside = (thinLines(arc, { thickness: 2, side: "inside" }) as ProfileShape[])[0]!.area;
    const outside = (thinLines(arc, { thickness: 2, side: "outside" }) as ProfileShape[])[0]!.area;
    expect(inside).toBeCloseTo((Math.PI / 4) * (100 - 64), 0);
    expect(outside).toBeCloseTo((Math.PI / 4) * (144 - 100), 0);
  });
});
