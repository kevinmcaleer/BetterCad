import { beforeAll, describe, expect, it } from "vitest";
import { newSketch, type Sketch } from "@bettercad/sketch";
import { Solver } from "@bettercad/sketch/solver";
import { newDoc } from "@bettercad/kernel/document";
import { addRebuilt, flatSided, rebuiltSketch } from "./rebuild";

let solver: Solver;
beforeAll(async () => {
  solver = await Solver.load();
});
const solve = (s: Sketch) => solver.solve(s);

/**
 * A closed mesh of a square plate, `size` across and `thick` deep, with a round hole of radius `r` through its middle:
 * 48 facets round the hole, as loose triangles wound outwards. `along` is the axis it is pushed along.
 */
function plate(size = 40, thick = 6, r = 5, along: 0 | 1 | 2 = 2, taper = 1) {
  const n = 48;
  const h = size / 2;
  const ring = (k: number, top: boolean): { in: number[]; out: number[] } => {
    const a = (k % n) * ((2 * Math.PI) / n);
    const [c, s] = [Math.cos(a), Math.sin(a)];
    const reach = h / Math.max(Math.abs(c), Math.abs(s));
    const z = top ? thick : 0;
    const f = top ? taper : 1;
    return { in: [r * c, r * s, z], out: [reach * c * f, reach * s * f, z] };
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

describe("Rebuild as a sketch and an extrude (#454)", () => {
  it("spots a plate with a hole, its thickness and its outline", () => {
    const flat = flatSided(plate())!;
    expect(flat.plane).toBe("XY");
    expect(flat.offset).toBeCloseTo(0, 6);
    expect(flat.thickness).toBeCloseTo(6, 6);
    expect(flat.what).toBe("4 lines and 1 circle");
    // The outline's volume is the mesh's, within the half a percent the issue asks: the hole is 48 flats in the mesh.
    expect(Math.abs(flat.volume - flat.meshVolume) / flat.meshVolume).toBeLessThan(0.005);
  });

  it("finds the thin way whichever axis the plate lies along", () => {
    expect(flatSided(plate(40, 6, 5, 0))!.plane).toBe("YZ");
    const onY = flatSided(plate(40, 6, 5, 1))!;
    expect(onY.plane).toBe("XZ");
    expect(onY.thickness).toBeCloseTo(6, 6);
  });

  it("turns away a part whose sides lean", () => {
    expect(flatSided(plate(40, 30, 5, 2, 0.8))).toBeNull();
  });

  it("makes a sketch that is held all the way, with sizes to change", () => {
    const flat = flatSided(plate())!;
    const built = rebuiltSketch(newSketch(), flat, solve);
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
    const built = rebuiltSketch(newSketch(), flatSided(plate())!, solve);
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
    expect(added.map((f) => f.type)).toEqual(["sketch", "extrude"]);
    const ex = added[1]!;
    if (ex.type !== "extrude") throw new Error("no extrude");
    expect(ex.distance).toBe(6);
    expect(ex.body.name).toBe("plate (rebuilt)");
    expect(r.doc.looks?.mesh1?.hidden).toBe(true);
  });
});
