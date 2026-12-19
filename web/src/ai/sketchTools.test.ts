import { beforeAll, describe, expect, it } from "vitest";
import { Solver } from "@bettercad/sketch/solver";
import { build, newDoc, type ModelDoc, type SketchFeature } from "@bettercad/kernel/document";
import { TOOLS, describeModel, runTool } from "./tools";
import { sketchRegions } from "./sketchTools";

let solver: Solver;
beforeAll(async () => {
  solver = await Solver.load();
});

const run = (doc: ModelDoc, name: string, input: unknown) => {
  const out = runTool(doc, name, input, solver);
  expect(out.error, out.result).toBeFalsy();
  return out;
};
const sketches = (doc: ModelDoc) => doc.features.filter((f): f is SketchFeature => f.type === "sketch");

describe("Ask AI sketches", () => {
  it("offers sketch tools before add_shape", () => {
    const names = TOOLS.map((t) => t.name);
    expect(names.indexOf("add_sketch")).toBeLessThan(names.indexOf("add_shape"));
    expect(names).toEqual(expect.arrayContaining(["add_sketch", "extrude", "revolve"]));
  });

  it("draws a plate with holes, fully constrained, with sizes that use parameters", () => {
    let doc = run(newDoc(), "set_parameter", { name: "width", value: 60 }).doc;
    const out = run(doc, "add_sketch", {
      name: "Base outline",
      plane: "XY",
      shapes: [
        { type: "rectangle", centre: { x: 0, y: 0 }, width: "width", height: 40 },
        { type: "circle", centre: { x: 25, y: 15 }, diameter: 3.4 },
        { type: "circle", centre: { x: -25, y: 15 }, diameter: 3.4 },
      ],
    });
    doc = out.doc;
    const [sk] = sketches(doc);
    expect(sk!.name).toBe("Base outline");
    expect(out.result).toMatch(/Fully constrained/);
    expect(sk!.sketch.dimensions.map((d) => d.expression)).toEqual(expect.arrayContaining(["width", "40", "3.4", "25", "15"]));
    expect(sk!.sketch.dimensions.every((d) => /^d\d+$/.test(d.name ?? ""))).toBe(true);
    const { list, filled } = sketchRegions(sk!.sketch);
    expect(list).toHaveLength(3);
    expect(filled).toHaveLength(1);
    expect(out.result).toMatch(/Regions: 1:/);
  });

  it("extrudes the filled region into a named body, distance from a parameter", () => {
    let doc = run(newDoc(), "set_parameter", { name: "thick", value: 4 }).doc;
    doc = run(doc, "add_sketch", {
      plane: "XY",
      shapes: [
        { type: "rectangle", centre: { x: 0, y: 0 }, width: 60, height: 40 },
        { type: "circle", centre: { x: 20, y: 0 }, diameter: 5 },
      ],
    }).doc;
    const out = run(doc, "extrude", { sketch: sketches(doc)[0]!.name, distance: "thick", name: "Base plate" });
    const b = build(out.doc);
    expect(b.failed.size).toBe(0);
    const plate = b.parts.find((p) => p.name === "Base plate")!;
    expect(plate.kind).toBe("solid");
    expect(out.made).toEqual([plate.id]);
    expect(plate.size.z).toBeCloseTo(4);
    expect(plate.size.x).toBeCloseTo(60);
    // Thicker by changing the parameter: the extrude follows.
    const thicker = run(out.doc, "set_parameter", { name: "thick", value: 6 }).doc;
    expect(build(thicker).parts.find((p) => p.name === "Base plate")!.size.z).toBeCloseTo(6);
  });

  it("re-solves a sketch when a parameter it uses changes", () => {
    let doc = run(newDoc(), "set_parameter", { name: "width", value: 50 }).doc;
    doc = run(doc, "add_sketch", { plane: "XY", shapes: [{ type: "rectangle", corner: { x: 0, y: 0 }, width: "width", height: 20 }] }).doc;
    doc = run(doc, "extrude", { sketch: sketches(doc)[0]!.id, distance: 5 }).doc;
    doc = run(doc, "set_parameter", { name: "width", value: 80 }).doc;
    expect(build(doc).parts[0]!.size.x).toBeCloseTo(80);
  });

  it("cuts through a body from a sketch on its top", () => {
    let doc = run(newDoc(), "add_sketch", { plane: "XY", shapes: [{ type: "rectangle", width: 30, height: 30 }] }).doc;
    doc = run(doc, "extrude", { sketch: sketches(doc)[0]!.id, distance: 5, name: "Block" }).doc;
    doc = run(doc, "add_sketch", { name: "Hole", plane: "XY", offset: 5, shapes: [{ type: "circle", diameter: 6 }] }).doc;
    const cut = run(doc, "extrude", { sketch: "Hole", operation: "cut", targets: ["Block"], through_all: true });
    const b = build(cut.doc);
    expect(b.failed.size).toBe(0);
    expect(b.parts.map((p) => p.name)).toEqual(["Block"]);
    expect(cut.doc.features.at(-1)).toMatchObject({ type: "extrude", operation: "cut", extent: "all" });
  });

  it("draws an outline with an arc, slots and polygons, and drops sizes that repeat", () => {
    const out = run(newDoc(), "add_sketch", {
      plane: "XZ",
      shapes: [
        {
          type: "outline",
          points: [
            { x: 0, y: 0 },
            { x: 40, y: 0 },
            { x: 40, y: 10 },
            { x: 20, y: 30, through: { x: 34.14, y: 24.14 } },
            { x: 0, y: 30 },
          ],
        },
        { type: "slot", centre: { x: 20, y: 10 }, length: 10, width: 4 },
        { type: "polygon", centre: { x: 8, y: 20 }, sides: 6, diameter: 7.4 },
      ],
    });
    const sk = sketches(out.doc)[0]!.sketch;
    expect(solver.solve(sk).status).toBe("ok");
    expect(sk.entities.some((e) => e.kind === "arc")).toBe(true);
    const { filled } = sketchRegions(sk);
    expect(filled).toHaveLength(1);
    const b = build(run(out.doc, "extrude", { sketch: sketches(out.doc)[0]!.id, distance: 8, direction: "symmetric" }).doc);
    expect(b.failed.size).toBe(0);
    expect(b.parts[0]!.size.y).toBeCloseTo(8);
  });

  it("revolves a half profile round the sketch's y axis", () => {
    let doc = run(newDoc(), "add_sketch", { plane: "XZ", shapes: [{ type: "rectangle", corner: { x: 0, y: 0 }, width: 15, height: 8 }] }).doc;
    const out = run(doc, "revolve", { sketch: sketches(doc)[0]!.id, axis: "y", name: "Wheel" });
    doc = out.doc;
    const b = build(doc);
    expect(b.failed.size).toBe(0);
    const wheel = b.parts.find((p) => p.name === "Wheel")!;
    expect(wheel.size.x).toBeCloseTo(30);
    expect(wheel.size.z).toBeCloseTo(8);
  });

  it("explains bad calls so the AI can fix them", () => {
    expect(runTool(newDoc(), "add_sketch", { plane: "XY", shapes: [] }).error).toBe(true);
    expect(runTool(newDoc(), "extrude", { sketch: "Nope", distance: 5 }).result).toMatch(/no sketch called Nope/);
    const doc = run(newDoc(), "add_sketch", { plane: "XY", shapes: [{ type: "circle", diameter: 10 }] }).doc;
    expect(runTool(doc, "extrude", { sketch: sketches(doc)[0]!.id, distance: 5, operation: "cut" }).result).toMatch(/Name the body/);
    expect(runTool(doc, "extrude", { sketch: sketches(doc)[0]!.id, distance: 5, profiles: [4] }).result).toMatch(/no region 4/);
  });

  it("lists sketches in the model description", () => {
    const doc = run(newDoc(), "add_sketch", { name: "Base outline", plane: "XY", shapes: [{ type: "circle", diameter: 10 }] }).doc;
    expect(describeModel(doc)).toMatch(/Sketches \(1\):\n- Base outline \(id f.*\): on XY, 1 region, 1 size/);
  });
});
