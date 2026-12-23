import { beforeAll, describe, expect, it } from "vitest";
import { addCombine, addHole, addFinish, addImport, addPart, addSurface, changeParts, newDoc, PRIMITIVES, type ModelDoc } from "../document";
import { loadOCCT, type OC } from "../occt/oc";
import { ModelBuilder } from "../occt/model";
import { writeStl } from "../export/mesh";
import { blobHash, toBase64 } from "../imports";
import { checkMesh } from "./mesh";

let oc: OC;
let m: ModelBuilder;
beforeAll(async () => {
  oc = await loadOCCT();
  m = new ModelBuilder(oc);
}, 60_000);

const check = (doc: ModelDoc, id: string) => m.checkGeometry(doc, undefined, id, checkMesh);

/** A 10 mm cube as loose triangles, wound outwards. */
function cube(): number[] {
  const c = (i: number) => [i & 1 ? 10 : 0, i & 2 ? 10 : 0, i & 4 ? 10 : 0];
  return [
    [0, 2, 3, 1],
    [4, 5, 7, 6],
    [0, 1, 5, 4],
    [2, 6, 7, 3],
    [0, 4, 6, 2],
    [1, 3, 7, 5],
  ].flatMap(([a, b, d, e]) => [a!, b!, d!, a!, d!, e!].flatMap(c));
}
/** A model with `soup` imported as the STL body "c", standing at x = 30. */
function imported(soup: number[]): ModelDoc {
  const u = new Uint8Array(writeStl("part", [{ name: "part", triangles: Float32Array.from(soup) }]));
  return addImport(
    newDoc("Imports"),
    { file: "part.stl", format: "stl", blob: blobHash(u), data: toBase64(u), bodies: [{ id: "c", name: "part" }], position: { x: 30, y: 0, z: 0 } },
    "imp",
  );
}

describe("Check geometry on the app's bodies (#859)", () => {
  it("finds nothing wrong with any library shape", () => {
    for (const kind of PRIMITIVES) {
      const r = check(addPart(newDoc(), kind, "p"), "p");
      expect([kind, r.closed, r.oriented, r.outward, r.problems.map((p) => p.kind), r.tidied]).toEqual([kind, true, true, true, [], undefined]);
    }
  });
  it("finds nothing wrong with a filleted, shelled box", () => {
    let doc = changeParts(addPart(newDoc(), "box", "b"), ["b"], "size", { x: 30, y: 20, z: 10 });
    doc = addFinish(doc, { type: "fillet", part: "b", refs: [0, 3, 5], size: 2 }, "f");
    doc = addFinish(doc, { type: "shell", part: "b", refs: [5], size: 1.5 }, "s");
    expect(check(doc, "b")).toMatchObject({ outward: true, problems: [] });
  });
  it("reads a surface as open, where it stands in the world", () => {
    let doc = changeParts(addPart(newDoc(), "box", "b"), ["b"], "size", { x: 20, y: 20, z: 20 });
    doc = changeParts(doc, ["b"], "position", { x: 50, y: 0, z: 10 });
    doc = addSurface(doc, { part: "b", refs: [5], distance: 0 }, "s", "top");
    const r = check(doc, "top");
    expect(r).toMatchObject({ closed: false, outward: false });
    expect(r.problems).toEqual([expect.objectContaining({ kind: "hole", count: 1 })]);
    const hole = r.problems[0]!.groups[0]!;
    expect(hole.length).toBeCloseTo(80, 3);
    expect(hole.box.min[0]).toBeCloseTo(40, 4);
    expect(hole.box.max[0]).toBeCloseTo(60, 4);
  });
  it("finds nothing wrong with a sound imported mesh", () => {
    const r = check(imported(cube()), "c");
    expect(r).toMatchObject({ closed: true, oriented: true, outward: true, problems: [] });
    expect(r.tidied).toBeUndefined();
    expect(r.volume).toBeCloseTo(1000, 3);
  });
  it("finds the hole in an imported mesh with two triangles missing, where the body stands", () => {
    const r = check(imported(cube().slice(18)), "c");
    expect(r.problems.map((p) => [p.kind, p.count])).toEqual([["hole", 1]]);
    // It has a gap, so it is not the case of "no gaps, yet not a solid".
    expect(r.unsewn).toBeUndefined();
    const hole = r.problems[0]!.groups[0]!;
    expect(hole.length).toBeCloseTo(40, 3);
    // The file's cube runs 0 to 10; the body stands centred on x = 30.
    expect(hole.box.min[0]).toBeCloseTo(25, 4);
    expect(hole.box.max[0]).toBeCloseTo(35, 4);
  });
  it("says what importing put right: a flipped triangle is in the file, not the body", () => {
    const soup = cube();
    for (let k = 0; k < 3; k++) [soup[3 + k], soup[6 + k]] = [soup[6 + k]!, soup[3 + k]!];
    const r = check(imported(soup), "c");
    expect(r).toMatchObject({ closed: true, oriented: true, outward: true, problems: [] });
    expect(r.tidied).toEqual({ flipped: 1, insideOut: 0, flat: 0, repeated: 0 });
    expect(r.unsewn).toBeUndefined();
  });
  it("says an inside-out file was turned the right way out", () => {
    const soup = cube();
    for (let t = 0; t < 12; t++) for (let k = 0; k < 3; k++) [soup[t * 9 + 3 + k], soup[t * 9 + 6 + k]] = [soup[t * 9 + 6 + k]!, soup[t * 9 + 3 + k]!];
    const r = check(imported(soup), "c");
    expect(r).toMatchObject({ outward: true, problems: [] });
    expect(r.tidied).toEqual({ flipped: 0, insideOut: 1, flat: 0, repeated: 0 });
  });
  it("brings a file with a repeated triangle in as a sound solid, and says the repeat was left out (#865)", () => {
    const doc = imported([...cube(), ...cube().slice(9, 18)]);
    const r = check(doc, "c");
    expect(r).toMatchObject({ closed: true, outward: true, problems: [] });
    expect(r.tidied).toEqual({ flipped: 0, insideOut: 0, flat: 0, repeated: 1 });
    expect(r.unsewn).toBeUndefined();
    expect(m.build(doc).bodies.find((b) => b.id === "c")!.mesh.open).toBeFalsy();
  });
  it("does the same for a triangle with no area", () => {
    const r = check(imported([...cube(), 0, 0, 0, 5, 0, 0, 10, 0, 0]), "c");
    expect(r).toMatchObject({ closed: true, outward: true, problems: [] });
    expect(r.tidied).toEqual({ flipped: 0, insideOut: 0, flat: 1, repeated: 0 });
    expect(r.unsewn).toBeUndefined();
  });
  it("checks the body alone once a step has changed it", () => {
    const doc = addSurface(imported(cube()), { part: "c", refs: [0], distance: 0, how: "unstitch" }, "u", "lid");
    const r = check(doc, "c");
    expect(r.tidied).toBeUndefined();
    expect(r.problems.map((p) => p.kind)).toEqual(["hole"]);
  });
  it("tells you where the fix is when Combine refuses a mesh with gaps (#869)", () => {
    let doc = addPart(imported(cube().slice(18)), "box", "b");
    doc = addCombine(doc, { mode: "combine", target: "c", tools: [{ id: "b", op: "join" }] }, "j");
    expect(new Map(m.build(doc).failed).get("j")).toBe("This mesh has gaps, so it can't be combined. Check geometry finds them and offers the fix.");
  });
  it("tells you the same when a hole is asked of a mesh with gaps (#869)", () => {
    const doc = addHole(
      imported(cube().slice(18)),
      {
        part: "c",
        frame: { origin: [0, 0, 10], x: [1, 0, 0], normal: [0, 0, 1] },
        points: [[5, 5]],
        size: "M3",
        fit: "printed",
        head: "none",
        depth: null,
      },
      "h",
    );
    expect(new Map(m.build(doc).failed).get("h")).toBe(
      "A hole needs a solid to cut, and this mesh has gaps. Close them first: Check geometry finds them and offers Close holes.",
    );
  });
});
