import type { TopoDS_Shape } from "replicad-opencascadejs";
import { beforeAll, describe, expect, it } from "vitest";
import { loadOCCT, type OC } from "./oc";
import { box, count, cylinder, measure, place } from "./shapes";
import { boundaryFill, cellsBetween, sheetOf, uncapped, withoutFaces } from "./surfaces";

let oc: OC;
beforeAll(async () => {
  oc = await loadOCCT();
}, 60_000);

const at = (shape: TopoDS_Shape, x: number, y: number, z: number) => place(oc, shape, { position: { x, y, z } });
/** A flat 40 × 40 surface at height z. */
const flat = (z: number) => at(sheetOf(oc, box(oc, { x: 40, y: 40, z: 1 }), [5], 0), 0, 0, z - 1);
/** The wall of a tube 20 across, from z = -5 to 35. */
const tube = () => at(uncapped(oc, cylinder(oc, { x: 20, y: 20, z: 40 }), { across: [0, 0, 1] }), 0, 0, -5);
const R = Math.PI * 100;

describe("Boundary fill (#875)", () => {
  it("finds the space a tube and two flat surfaces close off", () => {
    const cells = cellsBetween(oc, [tube(), flat(0), flat(30)]);
    expect(cells).toHaveLength(1);
    expect(measure(oc, cells[0]!).volume).toBeCloseTo(R * 30, 1);
  });
  it("finds each space when a third surface divides it, and fills all but the ones dropped", () => {
    const walls = [tube(), flat(0), flat(10), flat(30)];
    expect(
      cellsBetween(oc, walls)
        .map((c) => Math.round(measure(oc, c).volume))
        .sort((a, b) => a - b),
    ).toEqual([Math.round(R * 10), Math.round(R * 20)]);
    const all = boundaryFill(oc, walls);
    expect(count(oc, all, "solid")).toBe(2);
    expect(measure(oc, all).volume).toBeCloseTo(R * 30, 1);
    const upper = boundaryFill(oc, walls, [[0, 0, 5]]);
    expect(count(oc, upper, "solid")).toBe(1);
    expect(measure(oc, upper).volume).toBeCloseTo(R * 20, 1);
    expect(() =>
      boundaryFill(oc, walls, [
        [0, 0, 5],
        [0, 0, 20],
      ]),
    ).toThrow(/Keep at least one/);
  });
  it("fills an open box closed by a lid", () => {
    const b = box(oc, { x: 20, y: 20, z: 10 });
    const open = withoutFaces(oc, b, [5]);
    expect(measure(oc, boundaryFill(oc, [open, flat(10)])).volume).toBeCloseTo(4000, 2);
    expect(measure(oc, boundaryFill(oc, [open, flat(6)])).volume).toBeCloseTo(2400, 2);
  });
  it("says so when nothing is closed off", () => {
    expect(() => boundaryFill(oc, [tube(), flat(0)])).toThrow(/don't close off a space/);
    expect(() => boundaryFill(oc, [tube()])).toThrow(/at least two/);
  });
});
