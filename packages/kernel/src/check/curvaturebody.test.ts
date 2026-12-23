import { beforeAll, describe, expect, it } from "vitest";
import { addFinish, addPart, newDoc } from "../document";
import { loadOCCT, type OC } from "../occt/oc";
import { ModelBuilder } from "../occt/model";
import { curvature } from "./curvature";

let oc: OC;
beforeAll(async () => {
  oc = await loadOCCT();
}, 60_000);

describe("curvature map on a drawn body (#902)", () => {
  it("reads the fillets of a rounded cube as its tightest curve, and marks only them", () => {
    const doc = addFinish(addPart(newDoc(), "box", "b"), { type: "fillet", part: "b", refs: [...Array(12).keys()], size: 2 }, "f1");
    const r = new ModelBuilder(oc).build(doc);
    expect(r.failed).toEqual([]);
    const mesh = r.bodies[0]!.mesh;
    // Nothing is tighter than 1 mm: the fillets are 2 mm.
    const loose = curvature(mesh, 1);
    expect(loose.area).toBe(0);
    expect(loose.tightest).toBeGreaterThan(1.8);
    expect(loose.tightest).toBeLessThan(2.2);
    // Against 3 mm the fillets and corners are marked and the six flats are not: the rounded skin is
    // 12 quarter-tubes of 16 mm (12 · π · 16) and a whole 2 mm ball over the eight corners (16π).
    const tight = curvature(mesh, 3);
    const rounded = 12 * Math.PI * 16 + 16 * Math.PI;
    expect(tight.area).toBeGreaterThan(rounded * 0.95);
    expect(tight.area).toBeLessThan(rounded * 1.05);
  });
});
