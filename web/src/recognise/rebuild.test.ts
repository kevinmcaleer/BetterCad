import { beforeAll, describe, expect, it } from "vitest";
import { newSketch, type Sketch } from "@bettercad/sketch";
import { Solver } from "@bettercad/sketch/solver";
import { newDoc } from "@bettercad/kernel/document";
import { addRebuilt, drawRebuilt, flatSided, rebuiltSketch } from "./rebuild";

let solver: Solver;
beforeAll(async () => {
  solver = await Solver.load();
});
const solve = (s: Sketch) => solver.solve(s);

/**
 * A closed mesh of a square plate, `size` across and `thick` deep, with a round hole of radius `r` through its middle:
 * 48 facets round the hole, as loose triangles wound outwards. `along` is the axis it is pushed along.
 */
function plate(size = 40, thick = 6, r = 5, along: 0 | 1 | 2 = 2, taper = 1, ramp = 0) {
  const n = 48;
  const h = size / 2;
  const ring = (k: number, top: boolean): { in: number[]; out: number[] } => {
    const a = (k % n) * ((2 * Math.PI) / n);
    const [c, s] = [Math.cos(a), Math.sin(a)];
    const reach = h / Math.max(Math.abs(c), Math.abs(s));
    const z = top ? thick : 0;
    const f = top ? taper : 1;
    // A ramp cuts the +X side back at the top, from the bottom edge up: a chamfer the whole height of the plate.
    const x = top && ramp ? Math.min(reach * c * f, h - ramp) : reach * c * f;
    return { in: [r * c, r * s, z], out: [x, reach * s * f, z] };
  };
  const tris: number[][][] = [];
  for (let k = 0; k < n; k++) {
    const [a0, a1, b0, b1] = [ring(k, false), ring(k + 1, false), ring(k, true), ring(k + 1, true)];
    // Bottom (facing down), top (facing up), the outer wall and the hole's wall.
    tris.push([a0.in, a1.out, a0.out], [a0.in, a1.in, a1.out]);
    tris.push([b0.in, b0.out, b1.out], [b0.in, b1.out, b1.in]);
    tris.push([a0.out, a1.out, b1.out], [a0.out, b1.out, b0.out]);
    tris.push([a0.in, b1.in, a1.in], [a0.in, b0.in, b1.in]);
  }
  const turn = (v: number[]) => (along === 2 ? v : along === 0 ? [v[2]!, v[0]!, v[1]!] : [v[1]!, v[2]!, v[0]!]);
  const positions = tris.flatMap((t) => t.flatMap(turn));
  return { positions, indices: positions.map((_v, i) => i).slice(0, positions.length / 3) };
}

/**
 * A square plate drilled down its middle, built in levels from the bottom up: each `thick` deep with a hole of radius
 * `r` through it (0 for none). A wider level over a narrower one is a counterbore; none under a hole makes it blind.
 */
function drilledPlate(levels: { thick: number; r: number }[], size = 40) {
  const n = 48;
  const h = size / 2;
  const at = (k: number, r: number, z: number, outer: boolean): number[] => {
    const a = (k % n) * ((2 * Math.PI) / n);
    const [c, s] = [Math.cos(a), Math.sin(a)];
    const reach = outer ? h / Math.max(Math.abs(c), Math.abs(s)) : r;
    return [reach * c, reach * s, z];
  };
  const tris: number[][][] = [];
  // A flat ring at z between two radii (h and over means the outline), facing up or down. A radius of 0 is a fan.
  const ring = (z: number, r0: number, r1: number, up: boolean) => {
    for (let k = 0; k < n; k++) {
      const [a0, a1, b0, b1] = [at(k, r0, z, false), at(k + 1, r0, z, false), at(k, r1, z, r1 >= h), at(k + 1, r1, z, r1 >= h)];
      const quad =
        r0 > 0
          ? [
              [a0, b0, b1],
              [a0, b1, a1],
            ]
          : [[a0, b0, b1]];
      for (const t of quad) tris.push(up ? t : [t[0]!, t[2]!, t[1]!]);
    }
  };
  let z = 0;
  ring(0, levels[0]!.r, h, false);
  levels.forEach((l, i) => {
    const top = z + l.thick;
    for (let k = 0; k < n; k++) {
      const [a0, a1, b0, b1] = [at(k, 0, z, true), at(k + 1, 0, z, true), at(k, 0, top, true), at(k + 1, 0, top, true)];
      tris.push([a0, a1, b1], [a0, b1, b0]);
      if (!l.r) continue;
      const [c0, c1, d0, d1] = [at(k, l.r, z, false), at(k + 1, l.r, z, false), at(k, l.r, top, false), at(k + 1, l.r, top, false)];
      tris.push([c0, d1, c1], [c0, d0, d1]);
    }
    const next = levels[i + 1];
    if (!next) ring(top, l.r, h, true);
    else if (next.r > l.r) ring(top, l.r, next.r, true);
    else if (next.r < l.r) ring(top, next.r, l.r, false);
    z = top;
  });
  const positions = tris.flat(2);
  return { positions, indices: positions.map((_v, i) => i).slice(0, positions.length / 3) };
}

/** A closed box from `lo` to `hi`, as loose triangles wound outwards. */
function box(lo: number[], hi: number[]): number[][][] {
  const v = (i: number) => [i & 1 ? hi[0]! : lo[0]!, i & 2 ? hi[1]! : lo[1]!, i & 4 ? hi[2]! : lo[2]!];
  const quads = [
    [0, 2, 3, 1],
    [4, 5, 7, 6],
    [0, 1, 5, 4],
    [2, 6, 7, 3],
    [0, 4, 6, 2],
    [1, 3, 7, 5],
  ];
  return quads.flatMap(([a, b, c, d]) => [
    [v(a!), v(b!), v(c!)],
    [v(a!), v(c!), v(d!)],
  ]);
}

/**
 * A stepped part as a mesh: a 40 by 30 base 5 thick with a 20 by 10 block 8 tall on it, off to one side. The base's
 * top is one face with the block's foot cut out of it, as a slicer-ready file has it: no faces inside the part.
 */
function stepped(along: 0 | 1 | 2 = 2) {
  const base = box([0, 0, 0], [40, 30, 5]).filter((t) => !t.every((c) => c[2] === 5));
  const block = box([5, 10, 5], [25, 20, 13]).filter((t) => !t.every((c) => c[2] === 5));
  // The base's top round the block: four strips.
  const strip = (x0: number, y0: number, x1: number, y1: number) => [
    [
      [x0, y0, 5],
      [x1, y0, 5],
      [x1, y1, 5],
    ],
    [
      [x0, y0, 5],
      [x1, y1, 5],
      [x0, y1, 5],
    ],
  ];
  const top = [...strip(0, 0, 40, 10), ...strip(0, 20, 40, 30), ...strip(0, 10, 5, 20), ...strip(25, 10, 40, 20)];
  const turn = (v: number[]) => (along === 2 ? v : along === 0 ? [v[2]!, v[0]!, v[1]!] : [v[1]!, v[2]!, v[0]!]);
  const positions = [...base, ...block, ...top].flatMap((t) => t.flatMap(turn));
  return { positions, indices: positions.map((_v, i) => i).slice(0, positions.length / 3) };
}

describe("Rebuild as a sketch and an extrude (#454)", () => {
  it("reads a stepped part as a layer for each level", () => {
    const flat = flatSided(stepped())!;
    expect(flat.plane).toBe("XY");
    expect(flat.layers.map((l) => [l.offset, l.thickness, l.what])).toEqual([
      [0, 5, "4 lines"],
      [5, 8, "4 lines"],
    ]);
    expect(flat.thickness).toBeCloseTo(13, 6);
    expect(flat.volume).toBeCloseTo(40 * 30 * 5 + 20 * 10 * 8, 3);
    expect(flat.meshVolume).toBeCloseTo(flat.volume, 3);
    expect(flatSided(stepped(0))!.layers).toHaveLength(2);
  });

  it("takes the way with the fewest layers: a plate with a hole is one outline, not slices across its hole", () => {
    expect(flatSided(plate(40, 30, 5))!.layers).toHaveLength(1);
    expect(flatSided(plate(40, 30, 5))!.plane).toBe("XY");
  });

  it("rebuilds a stepped part as a sketch and an extrude for each layer, the second joined to the first", () => {
    const flat = flatSided(stepped())!;
    const made = addRebuilt(newDoc(), undefined, flat, solve, { id: "mesh", name: "bracket" });
    if (typeof made === "string") throw new Error(made);
    expect(made.dof).toBe(0);
    expect(made.doc.features.map((f) => f.type)).toEqual(["sketch", "extrude", "sketch", "extrude"]);
    const [first, second] = made.doc.features.filter((f) => f.type === "extrude");
    if (first?.type !== "extrude" || second?.type !== "extrude") throw new Error("no extrudes");
    expect([first.operation, first.distance, first.body.name]).toEqual(["new", 5, "bracket (rebuilt)"]);
    expect([second.operation, second.distance, second.target]).toEqual(["join", 8, made.body]);
    const sketches = made.doc.features.filter((f) => f.type === "sketch");
    expect(sketches.map((f) => (f.type === "sketch" && f.sketch.plane.kind === "world" ? f.sketch.plane.offset : null))).toEqual([0, 5]);
  });

  it("spots a plate with a hole, its thickness and its outline", () => {
    const flat = flatSided(plate())!;
    expect(flat.plane).toBe("XY");
    expect(flat.layers).toHaveLength(1);
    expect(flat.layers[0]!.offset).toBeCloseTo(0, 6);
    expect(flat.thickness).toBeCloseTo(6, 6);
    expect(flat.what).toBe("4 lines and 1 circle");
    // The round hole is not in the outline: it comes back as a Hole step, right through from the top.
    expect(flat.layers[0]!.pieces.map((f) => f.kind)).toEqual(["line", "line", "line", "line"]);
    expect(flat.holes).toHaveLength(1);
    expect(flat.holes[0]).toMatchObject({ offset: 6, down: true, depth: null, points: [[expect.closeTo(0, 3), expect.closeTo(0, 3)]] });
    expect(flat.holes[0]!.diameter).toBeCloseTo(10, 1);
    // The outline's volume is the mesh's, within the half a percent the issue asks: the hole is 48 flats in the mesh.
    expect(Math.abs(flat.volume - flat.meshVolume) / flat.meshVolume).toBeLessThan(0.005);
  });

  it("finds the thin way whichever axis the plate lies along", () => {
    expect(flatSided(plate(40, 6, 5, 0))!.plane).toBe("YZ");
    const onY = flatSided(plate(40, 6, 5, 1))!;
    expect(onY.plane).toBe("XZ");
    expect(onY.thickness).toBeCloseTo(6, 6);
  });

  it("turns away a part with a face that leans two ways at once", () => {
    const [a, b, c, d] = [
      [0, 0, 0],
      [30, 0, 0],
      [0, 30, 0],
      [0, 0, 30],
    ];
    const positions = [a, c, b, a, b, d, a, d, c, b, c, d].flat();
    expect(flatSided({ positions, indices: positions.map((_v, i) => i).slice(0, 12) })).toBeNull();
  });

  it("reads an edge cut away along its length as a cut from the side", () => {
    // A plate with a hole down through it, and its +X side sloped back 4 mm at the top.
    const flat = flatSided(plate(40, 6, 5, 2, 1, 4))!;
    expect(flat.plane).toBe("XY");
    expect(flat.layers).toHaveLength(1);
    // The layer is the plate as it stood before the cut: square, with its hole.
    expect(flat.layers[0]!.what).toBe("4 lines and 1 circle");
    expect(flat.cuts).toHaveLength(1);
    const cut = flat.cuts[0]!;
    expect(cut.plane).toBe("XZ");
    // The slope itself, closed round the outside of the part's corner.
    expect(cut.pieces.every((f) => f.kind === "line")).toBe(true);
    const slope = cut.pieces.find((f) => f.kind === "line" && Math.abs(f.a[0] - f.b[0]) > 1 && Math.abs(f.a[1] - f.b[1]) > 1);
    if (slope?.kind !== "line") throw new Error("no slope");
    expect([slope.a, slope.b].map((q) => q.map((v) => Math.round(v))).sort((p, q) => p[0]! - q[0]!)).toEqual([
      [16, 6],
      [20, 0],
    ]);
    // Right through, and a little past each end.
    expect(cut.distance).toBeGreaterThan(40);
  });

  it("adds a cut from the side after the extrudes", () => {
    const flat = flatSided(plate(40, 6, 5, 2, 1, 4))!;
    const made = addRebuilt(newDoc(), undefined, flat, solve, { id: "mesh", name: "plate" });
    if (typeof made === "string") throw new Error(made);
    expect(made.doc.features.map((f) => f.type)).toEqual(["sketch", "extrude", "hole", "sketch", "extrude"]);
    const last = made.doc.features[4]!;
    if (last.type !== "extrude") throw new Error("no cut");
    expect([last.operation, last.target]).toEqual(["cut", made.body]);
    const on = made.doc.features[3]!;
    expect(on.type === "sketch" && on.sketch.plane.kind === "world" ? on.sketch.plane.plane : null).toBe("XZ");
  });

  it("holds a loose island and sloping lines with sizes from the corner", () => {
    // A rectangle with a square set on its corner inside it, touching nothing: lengths alone leave it free to move.
    const line = (a: number[], b: number[]) => ({ kind: "line" as const, a: [a[0]!, a[1]!] as [number, number], b: [b[0]!, b[1]!] as [number, number] });
    const loop = (p: number[][]) => p.map((q, i) => line(q, p[(i + 1) % p.length]!));
    const pieces = [
      ...loop([
        [0, 0],
        [40, 0],
        [40, 30],
        [0, 30],
      ]),
      ...loop([
        [20, 9],
        [27, 15],
        [20, 21],
        [13, 15],
      ]),
    ];
    const built = rebuiltSketch(newSketch(), pieces, solve);
    expect(built.dof).toBe(0);
    expect(built.sketch.dimensions.some((d) => d.kind === "distanceX")).toBe(true);
    expect(built.seeds).toHaveLength(1);
  });

  it("draws the sketches ahead, one at a time, and the steps come out the same", async () => {
    const flat = flatSided(plate(40, 6, 5, 2, 1, 4))!;
    const steps: number[][] = [];
    const drawn = await drawRebuilt(flat, solve, (now, of) => steps.push([now, of]));
    expect(steps).toEqual([
      [1, 2],
      [2, 2],
    ]);
    const made = addRebuilt(newDoc(), undefined, flat, solve, { id: "mesh", name: "plate" }, drawn);
    const plain = addRebuilt(newDoc(), undefined, flat, solve, { id: "mesh", name: "plate" });
    if (typeof made === "string" || typeof plain === "string") throw new Error("not rebuilt");
    const shape = (d: typeof made.doc) =>
      d.features.map((f) =>
        f.type === "sketch"
          ? [f.sketch.plane, f.sketch.entities.length, f.sketch.dimensions.length]
          : f.type === "extrude"
            ? [f.operation, f.distance]
            : f.type,
      );
    expect(shape(made.doc)).toEqual(shape(plain.doc));
    expect(made.dof).toBe(0);
  });

  it("still turns away a plate whose sides all lean, as one outline", () => {
    // Four leaning sides are four cuts from the side, which is how it comes back: never as a plain outline.
    const flat = flatSided(plate(40, 30, 5, 2, 0.8));
    expect(flat === null || flat.cuts.length > 0).toBe(true);
  });

  /** The plate's outline with a circle in it, as a sketch has when a round cut is not a plain hole. */
  const withHole = () => [...flatSided(plate())!.layers[0]!.pieces, { kind: "circle" as const, c: [0, 0] as [number, number], r: 5 }];

  it("makes a sketch that is held all the way, with sizes to change", () => {
    const built = rebuiltSketch(newSketch(), withHole(), solve);
    expect(built.dof).toBe(0);
    expect(built.seeds).toHaveLength(1);
    const kinds = built.sketch.dimensions.map((d) => d.kind).sort();
    expect(kinds).toContain("diameter");
    expect(kinds).toContain("length");
    expect(built.sketch.dimensions.find((d) => d.kind === "diameter")!.value).toBeCloseTo(10, 1);
    expect(built.sketch.dimensions.find((d) => d.kind === "length")!.value).toBeCloseTo(40, 3);
    expect(["ok", "redundant"]).toContain(solve(built.sketch).status);
  });

  it("keeps the hole in place when a side is made longer", () => {
    // The issue's test: change the sketch's width and the part rebuilds with its hole where it was.
    const built = rebuiltSketch(newSketch(), withHole(), solve);
    const circle = (sk: Sketch) => {
      const c = sk.entities.find((e) => e.kind === "circle")!;
      const p = sk.entities.find((e) => e.id === (c as { c: string }).c) as { x: number; y: number };
      return [p.x, p.y];
    };
    const before = circle(built.sketch);
    const wider = {
      ...built.sketch,
      dimensions: built.sketch.dimensions.map((d) => (d.kind === "length" ? { ...d, value: d.value + 10, expression: `${d.value + 10}` } : d)),
    };
    const after = solve(wider);
    expect(after.status).toBe("ok");
    const xs = after.sketch.entities.flatMap((e) => (e.kind === "point" ? [e.x] : []));
    const ys = after.sketch.entities.flatMap((e) => (e.kind === "point" ? [e.y] : []));
    // Every length that was dimensioned grew by 10 mm, so the outline is bigger one way at least.
    expect(Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys))).toBeCloseTo(50, 3);
    expect(circle(after.sketch)[0]).toBeCloseTo(before[0]!, 3);
    expect(circle(after.sketch)[1]).toBeCloseTo(before[1]!, 3);
  });

  it("adds a sketch and an extrude, and hides the mesh", () => {
    const flat = flatSided(plate())!;
    const base = newDoc();
    const r = addRebuilt(base, undefined, flat, solve, { id: "mesh1", name: "plate" });
    if (typeof r === "string") throw new Error(r);
    const added = r.doc.features.slice(base.features.length);
    expect(added.map((f) => f.type)).toEqual(["sketch", "extrude", "hole"]);
    const ex = added[1]!;
    if (ex.type !== "extrude") throw new Error("no extrude");
    expect(ex.distance).toBe(6);
    expect(ex.body.name).toBe("plate (rebuilt)");
    expect(r.doc.looks?.mesh1?.hidden).toBe(true);
  });

  it("reads a hole that is wider at its mouth as a counterbore, and one that stops as a blind hole", () => {
    const bore = flatSided(
      drilledPlate([
        { thick: 6, r: 3 },
        { thick: 4, r: 6 },
      ]),
    )!;
    expect(bore.layers).toHaveLength(2);
    expect(bore.layers.flatMap((l) => l.pieces).some((f) => f.kind === "circle")).toBe(false);
    expect(bore.holes).toHaveLength(1);
    expect(bore.holes[0]).toMatchObject({ offset: 10, down: true, depth: null, head: { depth: 4 } });
    expect(bore.holes[0]!.diameter).toBeCloseTo(6, 1);
    expect(bore.holes[0]!.head!.diameter).toBeCloseTo(12, 1);

    const blind = flatSided(
      drilledPlate([
        { thick: 6, r: 0 },
        { thick: 4, r: 3 },
      ]),
    )!;
    expect(blind.holes).toHaveLength(1);
    expect(blind.holes[0]).toMatchObject({ offset: 10, down: true, depth: 4 });
    expect(blind.holes[0]!.head).toBeUndefined();

    // Drilled up from underneath: it starts on the bottom face and looks down.
    const under = flatSided(
      drilledPlate([
        { thick: 4, r: 3 },
        { thick: 6, r: 0 },
      ]),
    )!;
    expect(under.holes[0]).toMatchObject({ offset: 0, down: false, depth: 4 });
  });

  it("adds a counterbored hole as a Hole step on the top face", () => {
    const flat = flatSided(
      drilledPlate([
        { thick: 6, r: 3 },
        { thick: 4, r: 6 },
      ]),
    )!;
    const made = addRebuilt(newDoc(), undefined, flat, solve, { id: "mesh", name: "plate" });
    if (typeof made === "string") throw new Error(made);
    const hole = made.doc.features.find((f) => f.type === "hole")!;
    if (hole.type !== "hole") throw new Error("no hole");
    expect(hole).toMatchObject({ part: made.body, size: "custom", head: "counterbore", depth: null });
    expect(hole.frame.origin[2]).toBeCloseTo(10, 6);
    expect(hole.frame.normal).toEqual([0, 0, 1]);
    expect(hole.diameter).toBeCloseTo(6, 1);
    expect(hole.headSize).toMatchObject({ depth: 4 });
  });

  it("leaves a round island and a pocket that is wider inside in the sketches", () => {
    // Wider below than at its mouth on both ends: no drill makes that, so it stays as circles.
    const flat = flatSided(
      drilledPlate([
        { thick: 3, r: 3 },
        { thick: 4, r: 6 },
        { thick: 3, r: 3 },
      ]),
    )!;
    expect(flat.holes).toHaveLength(0);
    expect(flat.layers.flatMap((l) => l.pieces).filter((f) => f.kind === "circle")).toHaveLength(3);
  });

  it("keeps a tube's outside in the sketch and makes only its bore a hole", () => {
    const n = 48;
    const at = (k: number, r: number, z: number) => [r * Math.cos((k % n) * ((2 * Math.PI) / n)), r * Math.sin((k % n) * ((2 * Math.PI) / n)), z];
    const tris: number[][][] = [];
    for (let k = 0; k < n; k++) {
      const [a0, a1, b0, b1] = [at(k, 3, 0), at(k + 1, 3, 0), at(k, 3, 30), at(k + 1, 3, 30)];
      const [c0, c1, d0, d1] = [at(k, 5, 0), at(k + 1, 5, 0), at(k, 5, 30), at(k + 1, 5, 30)];
      tris.push([a0, c1, c0], [a0, a1, c1], [b0, d0, d1], [b0, d1, b1], [c0, c1, d1], [c0, d1, d0], [a0, b1, a1], [a0, b0, b1]);
    }
    const positions = tris.flat(2);
    const flat = flatSided({ positions, indices: positions.map((_v, i) => i).slice(0, positions.length / 3) })!;
    expect(flat.layers[0]!.pieces).toHaveLength(1);
    expect((flat.layers[0]!.pieces[0] as { r: number }).r).toBeCloseTo(5, 1);
    expect(flat.holes).toHaveLength(1);
    expect(flat.holes[0]!.diameter).toBeCloseTo(6, 1);
  });
});
