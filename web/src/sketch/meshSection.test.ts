import { describe, expect, it } from "vitest";
import { flattenCurve, type Frame } from "@bettercad/sketch";
import { fitOutline, sectionCurves, sectionOutlines, type Outline } from "./meshSection";

const XY: Frame = { origin: [0, 0, 0], x: [1, 0, 0], normal: [0, 0, 1] };
const at = (z: number): Frame => ({ ...XY, origin: [0, 0, z] });

/** A prism of the outline `ring` (x, y pairs, anticlockwise) from z = 0 to `height`, with flat ends, as loose triangles. */
function prism(ring: [number, number][], height: number, hole: [number, number][] = []) {
  const positions: number[] = [];
  const wall = (r: [number, number][]) => {
    for (let i = 0; i < r.length; i++) {
      const [a, b] = [r[i]!, r[(i + 1) % r.length]!];
      positions.push(a[0], a[1], 0, b[0], b[1], 0, b[0], b[1], height, a[0], a[1], 0, b[0], b[1], height, a[0], a[1], height);
    }
  };
  wall(ring);
  if (hole.length) wall([...hole].reverse());
  return { positions, indices: Array.from({ length: positions.length / 3 }, (_v, i) => i) };
}
const circle = (r: number, n: number, cx = 0, cy = 0): [number, number][] =>
  Array.from({ length: n }, (_v, i) => [cx + r * Math.cos((i / n) * 2 * Math.PI), cy + r * Math.sin((i / n) * 2 * Math.PI)]);
/** A slot: two half circles of radius r, their centres 2a apart along X. */
const slot = (a: number, r: number, n: number): [number, number][] => [
  ...Array.from({ length: n + 1 }, (_v, i): [number, number] => [
    a + r * Math.cos(-Math.PI / 2 + (i / n) * Math.PI),
    r * Math.sin(-Math.PI / 2 + (i / n) * Math.PI),
  ]),
  ...Array.from({ length: n + 1 }, (_v, i): [number, number] => [
    -a + r * Math.cos(Math.PI / 2 + (i / n) * Math.PI),
    r * Math.sin(Math.PI / 2 + (i / n) * Math.PI),
  ]),
];
const kinds = (list: { kind: string }[]) =>
  list
    .map((f) => f.kind)
    .sort()
    .join(",");

describe("mesh section (#898)", () => {
  it("cuts a box into one closed outline of four corners' worth of points", () => {
    const box = prism(
      [
        [0, 0],
        [20, 0],
        [20, 10],
        [0, 10],
      ],
      8,
    );
    const outlines = sectionOutlines(box, at(3));
    expect(outlines).toHaveLength(1);
    expect(outlines[0]!.closed).toBe(true);
    expect(kinds(fitOutline(outlines[0]!, 0.01))).toBe("line,line,line,line");
  });

  it("misses a body the plane does not pass through", () => {
    expect(sectionOutlines(prism(circle(5, 12), 8), at(20))).toEqual([]);
    expect(sectionCurves(prism(circle(5, 12), 8), at(20), "b")).toBeNull();
  });

  it("reads a round bar as one circle, whatever the mesh's facets", () => {
    for (const n of [24, 48, 96]) {
      const outlines = sectionOutlines(prism(circle(10, n), 8), at(3));
      const fit = fitOutline(outlines[0]!, 0.1);
      expect(fit).toHaveLength(1);
      expect(fit[0]).toMatchObject({ kind: "circle" });
      // The facets' middles sit inside the true circle, so the reading is a little under: within a hundredth.
      expect((fit[0] as { r: number }).r).toBeGreaterThan(9.9);
      expect((fit[0] as { r: number }).r).toBeLessThanOrEqual(10.0001);
    }
  });

  it("reads a slot as two lines and two arcs", () => {
    const outlines = sectionOutlines(prism(slot(10, 4, 24), 8), at(3));
    expect(outlines).toHaveLength(1);
    const fit = fitOutline(outlines[0]!, 0.02);
    expect(kinds(fit)).toBe("arc,arc,line,line");
    for (const f of fit) if (f.kind === "arc") expect(f.r).toBeCloseTo(4, 1);
  });

  it("gives a plate with a hole two outlines: its edge and the hole", () => {
    const plate = prism(
      [
        [-15, -10],
        [15, -10],
        [15, 10],
        [-15, 10],
      ],
      5,
      circle(4, 48),
    );
    const r = sectionCurves(plate, at(2), "b")!;
    expect(r.outlines).toBe(2);
    expect(r.curves).toHaveLength(5);
    expect(r.said).toBe("Brought in 4 lines and 1 circle");
    // Each comes into the sketch named by its shape, as a model edge does.
    const named = r.curves.map((c) => flattenCurve(at(2), c.points));
    expect(kinds(named)).toBe("circle,line,line,line,line");
    const hole = named.find((f) => f.kind === "circle") as { r: number };
    expect(hole.r).toBeCloseTo(4, 1);
    for (const c of r.curves) expect(c.from).toEqual({ body: "b" });
  });

  it("hands arcs over as arcs, turning the way the outline does", () => {
    const r = sectionCurves(prism(slot(10, 4, 24), 8), at(3), "b")!;
    const named = r.curves.map((c) => flattenCurve(at(3), c.points));
    expect(kinds(named)).toBe("arc,arc,line,line");
    // Each arc bulges outwards, past the straight sides' ends: its middle is 4 mm beyond its centre.
    for (const c of r.curves) if (c.points.length > 2) expect(Math.abs(c.points[(c.points.length - 1) >> 1]![0])).toBeCloseTo(14, 1);
    // The ends of each curve meet the next: every end point is shared by two curves.
    const ends = r.curves.flatMap((c) => [c.points[0]!, c.points[c.points.length - 1]!]).map((p) => p.map((v) => v.toFixed(4)).join(","));
    for (const e of ends) expect(ends.filter((x) => x === e)).toHaveLength(2);
  });

  it("follows the body where a matrix has moved it", () => {
    const moved = { ...prism(circle(5, 48), 8), matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 30, 0, 0, 1] };
    const fit = fitOutline(sectionOutlines(moved, at(3))[0]!, 0.05)[0] as { c: [number, number] };
    expect(fit.c[0]).toBeCloseTo(30, 3);
  });

  it("reads a faceted ball cut off its middle as one circle of the right size", () => {
    // 24 rings of 48 facets, as a coarse STL has: the cut's corners sit up to 0.09 mm inside the true circle.
    const [r, bands, slices] = [20, 24, 48];
    const p = (i: number, j: number) => {
      const [a, b] = [(Math.PI * i) / bands, (2 * Math.PI * (j % slices)) / slices];
      return [r * Math.sin(a) * Math.cos(b), r * Math.sin(a) * Math.sin(b), r * Math.cos(a)];
    };
    const positions: number[] = [];
    for (let i = 0; i < bands; i++)
      for (let j = 0; j < slices; j++) {
        if (i > 0) positions.push(...p(i, j), ...p(i + 1, j), ...p(i, j + 1));
        if (i < bands - 1) positions.push(...p(i, j + 1), ...p(i + 1, j), ...p(i + 1, j + 1));
      }
    const ball = { positions, indices: positions.map((_v, i) => i).slice(0, positions.length / 3) };
    // A plane standing 3.1 mm off the middle and a touch off square to the facets.
    const frame: Frame = { origin: [1.3, 3.1, 0], x: [1, 0, 0], normal: [0, 1, 0] };
    const cut = sectionCurves(ball, frame, "b")!;
    expect(cut.said).toBe("Brought in 1 circle");
    const named = flattenCurve(frame, cut.curves[0]!.points) as { kind: string; r: number };
    expect(named.kind).toBe("circle");
    expect(Math.abs(named.r - Math.sqrt(20 * 20 - 3.1 * 3.1))).toBeLessThan(0.1);
    // Through the poles too, where every facet of the top ring meets at one corner.
    expect(sectionCurves(ball, { origin: [0, 0, 0], x: [1, 0, 0], normal: [0, 1, 0] }, "b")!.said).toBe("Brought in 1 circle");
  });

  it("never reads the corners of a square notch as an arc", () => {
    // Found on a real machined part: four corners of a rectangle lie on a circle, and so do a step's.
    const stepped: [number, number][] = [
      [0, 0],
      [30, 0],
      [30, 10],
      [24, 10],
      [24, 14],
      [18, 14],
      [18, 10],
      [6, 10],
      [6, 13],
      [0, 13],
    ];
    const fit = fitOutline(sectionOutlines(prism(stepped, 8), at(3))[0]!, 0.005);
    expect(kinds(fit)).toBe(Array(10).fill("line").join(","));
  });

  it("keeps a straight side out of the coarse fillet it leads into", () => {
    // A 40 by 20 plate with 5 mm corners drawn as six facets each, so a facet (1.3 mm) is as long as a short side.
    const corner = (cx: number, cy: number, from: number): [number, number][] =>
      Array.from({ length: 7 }, (_v, i): [number, number] => [
        cx + 5 * Math.cos(from + (i / 6) * (Math.PI / 2)),
        cy + 5 * Math.sin(from + (i / 6) * (Math.PI / 2)),
      ]);
    const ring = [...corner(35, 15, 0), ...corner(5, 15, Math.PI / 2), ...corner(5, 5, Math.PI), ...corner(35, 5, 1.5 * Math.PI)];
    // A 1.5 mm flat let into the top side, beside a corner.
    ring.splice(7, 0, [33.5, 20], [33.5, 19], [8, 19], [8, 20]);
    const fit = fitOutline(sectionOutlines(prism(ring, 8), at(3))[0]!, 0.005);
    const arcs = fit.filter((f) => f.kind === "arc") as { r: number }[];
    expect(arcs).toHaveLength(4);
    for (const a of arcs) expect(a.r).toBeCloseTo(5, 3);
    expect(fit.filter((f) => f.kind === "line")).toHaveLength(8);
  });

  it("leaves an open outline open", () => {
    const open: Outline = {
      closed: false,
      pts: [
        [0, 0],
        [5, 0],
        [10, 0],
        [10, 5],
      ],
    };
    expect(fitOutline(open, 0.01)).toEqual([
      { kind: "line", a: [0, 0], b: [10, 0] },
      { kind: "line", a: [10, 0], b: [10, 5] },
    ]);
  });
});
