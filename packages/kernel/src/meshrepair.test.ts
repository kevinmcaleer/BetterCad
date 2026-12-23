import { beforeAll, describe, expect, it } from "vitest";
import { addFinish, addImport, featureSummary, newDoc, type ModelDoc } from "./document";
import { loadOCCT, type OC } from "./occt/oc";
import { ModelBuilder } from "./occt/model";
import { writeStl } from "./export/mesh";
import { blobHash, toBase64 } from "./imports";
import { loadMeshCombine } from "./mesh/combine";
import { checkMesh } from "./check/mesh";

let oc: OC;
beforeAll(async () => {
  oc = await loadOCCT();
}, 60_000);

function box(size: [number, number, number], at: [number, number, number] = [0, 0, 0]): number[] {
  const c = (i: number) => [at[0] + (i & 1 ? size[0] : 0), at[1] + (i & 2 ? size[1] : 0), at[2] + (i & 4 ? size[2] : 0)];
  return [
    [0, 2, 3, 1],
    [4, 5, 7, 6],
    [0, 1, 5, 4],
    [2, 6, 7, 3],
    [0, 4, 6, 2],
    [1, 3, 7, 5],
  ].flatMap(([a, b, d, e]) => [a!, b!, d!, a!, d!, e!].flatMap(c));
}
/** A ball of rings of triangles, with the cap above ring `open` left off. */
function ball(r: number, bands: number, slices: number, open = 0): number[] {
  const p = (i: number, j: number) => {
    const a = (Math.PI * i) / bands;
    const b = (2 * Math.PI * (j % slices)) / slices;
    return [r * Math.sin(a) * Math.cos(b), r * Math.sin(a) * Math.sin(b), r * Math.cos(a)];
  };
  const out: number[] = [];
  for (let i = open; i < bands; i++)
    for (let j = 0; j < slices; j++) {
      if (i > 0) out.push(...p(i, j), ...p(i + 1, j + 1), ...p(i, j + 1));
      if (i < bands - 1) out.push(...p(i, j), ...p(i + 1, j), ...p(i + 1, j + 1));
    }
  return out;
}
function imported(t: ArrayLike<number>): ModelDoc {
  const u = new Uint8Array(writeStl("part", [{ name: "part", triangles: Float32Array.from(t) }]));
  return addImport(
    newDoc("I"),
    { file: "part.stl", format: "stl", blob: blobHash(u), data: toBase64(u), bodies: [{ id: "c", name: "part" }], position: { x: 30, y: 0, z: 0 } },
    "imp",
  );
}
const old = (doc: ModelDoc): ModelDoc => ({ ...doc, features: doc.features.map((f) => (f.type === "import" ? { ...f, skin: undefined } : f)) });
const body = (m: ModelBuilder, doc: ModelDoc) => {
  const r = m.build(doc);
  return { failed: r.failed, ...r.bodies.find((b) => b.id === "c")! };
};

describe("repairs on a mesh held as triangles (#854, #864, #865)", () => {
  it("erases and fills faces of a mesh too big to be built as a solid (#891)", () => {
    // 79,600 triangles in 39,000 faces: past what the solid route can hold, so this only works on the triangles.
    const m = new ModelBuilder(oc);
    const base = imported(ball(20, 200, 200));
    const whole = body(m, base);
    expect(whole.measure.faces).toBeGreaterThan(30_000);
    const filled = addFinish(base, { type: "deleteFace", part: "c", refs: [0, 1, 2, 3, 4, 5, 6, 7], size: 0, fill: true }, "ef");
    const after = body(m, filled);
    expect(after.failed).toEqual([]);
    expect(after.measure.solids).toBe(1);
    // The faces by the pole are all but flat, so the fill puts back what was there to within a few mm³.
    expect(Math.abs(after.measure.volume - whole.measure.volume)).toBeLessThan(5);
    const smooth = addFinish(base, { type: "deleteFace", part: "c", refs: [0, 1, 2, 3, 4, 5, 6, 7], size: 0, fill: true, smooth: true }, "ef");
    expect(body(m, smooth)).toMatchObject({ failed: [], measure: { solids: 1 } });
    expect(
      featureSummary(
        smooth,
        smooth.features.find((f) => f.id === "ef")!,
      ),
    ).toBe("8 faces off part, filled smooth");
    // Left open instead, it is a mesh with one hole, which the check finds.
    const opened = addFinish(base, { type: "deleteFace", part: "c", refs: [0, 1, 2, 3, 4, 5, 6, 7], size: 0, open: true }, "ef");
    expect(body(m, opened).failed).toEqual([]);
    expect(m.checkGeometry(opened, undefined, "c", checkMesh).problems.map((x) => x.kind)).toEqual(["hole"]);
  }, 120_000);

  it("closes a hole smooth as a step, and says so", () => {
    const m = new ModelBuilder(oc);
    const open = ball(20, 16, 24, 3);
    const flat = body(m, addFinish(imported(open), { type: "closeHoles", part: "c", refs: [], size: 0 }, "h1"));
    const doc = addFinish(imported(open), { type: "closeHoles", part: "c", refs: [], size: 0, smooth: true }, "h1");
    const smooth = body(m, doc);
    expect(smooth.failed).toEqual([]);
    expect(smooth.measure.solids).toBe(1);
    expect(smooth.measure.volume).toBeGreaterThan(flat.measure.volume + 300);
    expect(
      featureSummary(
        doc,
        doc.features.find((f) => f.id === "h1")!,
      ),
    ).toBe("Every hole of part, filled smooth");
  }, 120_000);

  it("closes only the holes up to a size, and the check's hole sizes say which those are", () => {
    // What the Close holes panel does: it reads each hole's size from the check, and counts the ones the size takes in.
    const two = [...box([10, 10, 10]).slice(18), ...box([2, 2, 2], [40, 0, 0]).slice(18)];
    const m = new ModelBuilder(oc);
    const across = (b: { min: number[]; max: number[] }) => Math.hypot(b.max[0]! - b.min[0]!, b.max[1]! - b.min[1]!, b.max[2]! - b.min[2]!);
    const holes = (doc: ModelDoc) =>
      (m.checkGeometry(doc, undefined, "c", checkMesh).problems.find((x) => x.kind === "hole")?.groups ?? []).map((g) => across(g.box));
    const sizes = holes(imported(two)).sort((a, b) => a - b);
    expect(sizes).toHaveLength(2);
    expect(sizes[0]).toBeCloseTo(2.83, 2);
    expect(sizes[1]).toBeCloseTo(14.14, 2);
    const doc = addFinish(imported(two), { type: "closeHoles", part: "c", refs: [], size: 5 }, "h1");
    expect(body(m, doc).failed).toEqual([]);
    expect(holes(doc)).toHaveLength(1);
    expect(
      featureSummary(
        doc,
        doc.features.find((f) => f.id === "h1")!,
      ),
    ).toBe("Holes of part up to 5 mm across");
  }, 120_000);

  it("closes a small mesh to the same solid as the solid route, and a later solid step still works", () => {
    const doc = addFinish(imported(box([10, 20, 30]).slice(18)), { type: "closeHoles", part: "c", refs: [], size: 0 }, "h1");
    const now = body(new ModelBuilder(oc), doc);
    const was = body(new ModelBuilder(oc), old(doc));
    expect(now.failed).toEqual([]);
    expect(now.measure).toMatchObject({ solids: 1, faces: 6 });
    expect(now.measure.volume).toBeCloseTo(was.measure.volume, 4);
    // Erase the face drawn as number 0 and fill the gap: still the 6,000 mm³ block.
    const again = body(new ModelBuilder(oc), addFinish(doc, { type: "deleteFace", part: "c", refs: [0], size: 0, fill: true }, "ef"));
    expect(again.failed).toEqual([]);
    expect(again.measure).toMatchObject({ solids: 1, faces: 6 });
    expect(again.measure.volume).toBeCloseTo(6000, 3);
  }, 120_000);

  it("closes a 90,000 triangle mesh, far too big for the solid route, into one solid", () => {
    const t = ball(20, 226, 224, 20);
    expect(t.length / 9).toBeGreaterThan(90_000);
    const m = new ModelBuilder(oc);
    const before = body(m, imported(t));
    expect(before.measure.solids).toBe(0);
    const from = Date.now();
    const after = body(m, addFinish(imported(t), { type: "closeHoles", part: "c", refs: [], size: 0 }, "h1"));
    expect(Date.now() - from).toBeLessThan(15_000);
    expect(after.failed).toEqual([]);
    expect(after.measure.solids).toBe(1);
    expect(after.measure.volume).toBeGreaterThan(33_000);
  }, 300_000);

  it("removes a speck beside a big mesh", () => {
    const t = [...ball(20, 226, 224), ...box([0.2, 0.2, 0.2], [30, 0, 0])];
    const m = new ModelBuilder(oc);
    const wide = body(m, imported(t)).measure.bbox;
    const after = body(m, addFinish(imported(t), { type: "removeLoose", part: "c", refs: [], size: 0 }, "r1"));
    expect(after.failed).toEqual([]);
    expect(after.measure.solids).toBe(1);
    expect(wide.max[0] - wide.min[0]).toBeCloseTo(50.2, 1);
    expect(after.measure.bbox.max[0] - after.measure.bbox.min[0]).toBeCloseTo(40, 1);
  }, 300_000);

  it("counts a new import's holes and loose bits for the import notice (#869)", () => {
    const info = (t: number[]) => {
      const u = new Uint8Array(writeStl("part", [{ name: "part", triangles: Float32Array.from(t) }]));
      return new ModelBuilder(oc).inspect({ name: "part.stl", format: "stl", blob: blobHash(u), data: toBase64(u) }).bodies[0]!;
    };
    expect(info(box([10, 10, 10]))).toEqual({ name: "part", open: false, triangles: 12 });
    expect(info(box([10, 10, 10]).slice(18))).toMatchObject({ open: true, holes: 1 });
    expect(info([...box([20, 20, 20]).slice(18), ...box([0.2, 0.2, 0.2], [30, 0, 0])])).toMatchObject({ open: true, holes: 1, loose: 1 });
    // Two parts of a like size are not loose bits.
    expect(info([...box([20, 20, 20]), ...box([15, 15, 15], [30, 0, 0])])).toEqual({ name: "part", open: true, triangles: 24 });
  });

  it("says what a repair found nothing to do on, and leaves the mesh drawn", () => {
    const r = new ModelBuilder(oc).build(addFinish(imported(box([10, 10, 10])), { type: "closeHoles", part: "c", refs: [], size: 0 }, "h1"));
    expect(new Map(r.failed).get("h1")).toMatch(/already a closed solid/);
    expect(r.bodies.find((b) => b.id === "c")!.measure.solids).toBe(1);
  }, 120_000);
});

describe("Join pieces on a mesh held as triangles (#866)", () => {
  const two = () => imported([...box([10, 10, 10]), ...box([10, 10, 10], [5, 5, 5])]);
  const join = (doc: ModelDoc) => addFinish(doc, { type: "joinPieces", part: "c", refs: [], size: 0 }, "j1");

  it("makes one solid of two boxes that run through each other", async () => {
    const m = new ModelBuilder(oc);
    m.meshCombine = await loadMeshCombine();
    const before = body(m, two());
    expect(before.measure.solids).toBe(0);
    const after = body(m, join(two()));
    expect(after.failed).toEqual([]);
    expect(after.measure.solids).toBe(1);
    expect(after.measure.volume).toBeCloseTo(1875, 2);
    expect(after.mesh.open).toBeFalsy();
  });
  it("says why when the pieces don't touch, and when the mesh is from before meshes were held as triangles", async () => {
    const m = new ModelBuilder(oc);
    m.meshCombine = await loadMeshCombine();
    const apart = join(imported([...box([10, 10, 10]), ...box([10, 10, 10], [30, 0, 0])]));
    expect(body(m, apart).failed).toEqual([["j1", "These pieces don't touch, so there is nothing to join. Separate makes each one a body."]]);
    expect(body(m, old(join(two()))).failed).toEqual([["j1", "Join pieces works on an imported mesh, before any step that is not a mesh tool or a repair."]]);
  });
  it("asks you to wait while Manifold is still loading", () => {
    expect(body(new ModelBuilder(oc), join(two())).failed).toEqual([["j1", "The mesh tools are still loading. Try again in a moment."]]);
  });
});

describe("an import with a hollow in it (#866)", () => {
  it("is one solid, less what the hollow holds, and the check counts the hollow", async () => {
    const inner = box([4, 4, 4], [3, 3, 3]);
    // Facing inwards, as a program that means a hollow saves it.
    for (let i = 0; i < inner.length; i += 9) for (let k = 0; k < 3; k++) [inner[i + 3 + k], inner[i + 6 + k]] = [inner[i + 6 + k]!, inner[i + 3 + k]!];
    const doc = imported([...box([10, 10, 10]), ...inner]);
    const m = new ModelBuilder(oc);
    const b = body(m, doc);
    expect(b.failed).toEqual([]);
    expect(b.measure.solids).toBe(1);
    expect(b.measure.volume).toBeCloseTo(936, 3);
    expect(b.mesh.open).toBeFalsy();
    expect(m.checkGeometry(doc, undefined, "c", checkMesh)).toMatchObject({ shells: 2, hollows: 1, closed: true, problems: [] });
    // A fillet needs the solid itself: built with the hollow in it.
    const cut = body(m, addFinish(doc, { type: "closeHoles", part: "c", refs: [], size: 0 }, "h"));
    expect(cut.failed).toEqual([["h", "This body has no holes: it is already a closed solid."]]);
  });
});
