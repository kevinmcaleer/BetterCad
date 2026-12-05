import { describe, expect, it } from "vitest";
import { readStl, writeStl } from "@bettercad/kernel/mesh-files";
import { addPart, addPattern, build, newDoc, type ModelDoc } from "../state/document";
import { copyGroups, placeCopies, type PlacedCopy } from "./groupCopies";
import { groupPatterns, type AssemblyPart } from "./exportSteps";

const LINK = "models/Rover-Link.stl";
const ROW = { count1: 4, spacing1: 10 };

/** A 2 mm cube with its corner at the origin, as a binary STL. */
function cube(): ArrayBuffer {
  const q = (a: number[], b: number[], c: number[], d: number[]) => [...a, ...b, ...c, ...a, ...c, ...d];
  const p = (x: number, y: number, z: number) => [x * 2, y * 2, z * 2];
  const t = [
    ...q(p(0, 0, 0), p(1, 0, 0), p(1, 1, 0), p(0, 1, 0)),
    ...q(p(0, 0, 1), p(1, 0, 1), p(1, 1, 1), p(0, 1, 1)),
    ...q(p(0, 0, 0), p(1, 0, 0), p(1, 0, 1), p(0, 0, 1)),
    ...q(p(0, 1, 0), p(1, 1, 0), p(1, 1, 1), p(0, 1, 1)),
    ...q(p(0, 0, 0), p(0, 1, 0), p(0, 1, 1), p(0, 0, 1)),
    ...q(p(1, 0, 0), p(1, 1, 0), p(1, 1, 1), p(1, 0, 1)),
  ];
  return writeStl("cube", [{ name: "cube", triangles: new Float32Array(t) }]);
}

/** A link and 3 copies of it in a row, as the parts export places them. */
function row(): { doc: ModelDoc; placed: PlacedCopy[] } {
  let doc = addPart(newDoc("Rover"), "box", "link");
  doc = addPart(doc, "box", "body");
  doc = addPattern(doc, { kind: "rect", parts: ["link"], ...ROW }, "pat");
  const ids = build(doc).parts.map((p) => p.id);
  // Count 4 in a row and 1 across: the link and 3 copies.
  expect(ids).toEqual(["link", "pat.link.0", "pat.link.1", "pat.link.2", "body"]);
  const placed: PlacedCopy[] = [
    { id: "body", name: "Body", file: "models/Rover-Body.stl", position: [0, 0, 20] },
    ...["link", "pat.link.0", "pat.link.1", "pat.link.2"].map((id, k): PlacedCopy => ({ id, name: "Link", file: LINK, position: [k * 10, 0, 1] })),
  ];
  return { doc, placed };
}

describe("a pattern's copies sent as one part", () => {
  it("groups the piece and its copies, printed from one STL", () => {
    const { doc, placed } = row();
    const groups = copyGroups(doc, doc.features.length, placed, () => undefined);
    expect(groups).toEqual([
      {
        feature: "pat",
        name: expect.stringContaining("(4 × Link)"),
        parts: ["link", "pat.link.0", "pat.link.1", "pat.link.2"],
        pieces: { file: LINK, count: 4 },
      },
    ]);
  });

  it("leaves copies apart when they're in different components or printed from different files", () => {
    const { doc, placed } = row();
    expect(copyGroups(doc, doc.features.length, placed, (id) => (id === "pat.link.1" ? "l1" : undefined))).toEqual([]);
    const odd = placed.map((p) => (p.id === "pat.link.2" ? { ...p, file: "models/Other.stl" } : p));
    expect(copyGroups(doc, doc.features.length, odd, () => undefined)).toEqual([]);
  });

  it("puts every copy where it sits in one STL, its middle where the group's middle is", () => {
    const made = placeCopies("Track", cube(), [{ position: [0, 0, 1] }, { position: [10, 0, 1], rotation: [0, 0, 90] }]);
    expect(made.position).toEqual([5, 0, 1]);
    const t = readStl(made.data);
    expect(t.length).toBe(2 * 12 * 9);
    const zs = Array.from(t).filter((_, i) => i % 3 === 2);
    expect(Math.min(...zs)).toBeCloseTo(0);
    const xs = Array.from(t).filter((_, i) => i % 3 === 0);
    expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(12);
  });

  it("swaps the copies for one assembled part in the assembly, and keeps the piece's STL to print", () => {
    const { doc, placed } = row();
    const files = [
      { name: "models/Rover-Body.stl", data: new Uint8Array(cube()) },
      { name: LINK, data: new Uint8Array(cube()) },
    ];
    const parts: AssemblyPart[] = groupPatterns(doc, doc.features.length, placed, files);
    expect(parts.map((p) => p.name)).toEqual(["Body", expect.stringContaining("(4 × Link)")]);
    const group = parts[1]!;
    expect(group.pieces).toEqual({ file: LINK, count: 4 });
    expect(group.file).toMatch(/^models\/Rover-.* assembled\.stl$/);
    expect(group.position).toEqual([15, 0, 1]);
    expect(files.map((f) => f.name)).toEqual(["models/Rover-Body.stl", LINK, group.file]);
  });
});
