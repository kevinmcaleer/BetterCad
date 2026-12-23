import { describe, expect, it } from "vitest";
import { Draft, newSketch, type Sketch } from "@bettercad/sketch";
import { addDesign, addParam, newDoc, type SketchFeature } from "./document";

// A design from another tool (#1051): its parameters and sketches join the model without breaking names already there.

/** A 20 × 10 mm rectangle-ish sketch whose width is the size `name`, driven by `expression`. */
function sized(name: string, expression: string): Sketch {
  const s = newSketch({ kind: "world", plane: "XY", offset: 0 });
  const d = new Draft(s);
  const a = d.point([0, 0]);
  const b = d.point([20, 0]);
  const l = d.line(a, b, { auto: false });
  d.dimension("length", [l], 20, { name, expression });
  return d.done().sketch;
}

describe("addDesign", () => {
  it("adds the bodies, each sketch as a step named as Fusion named it, and the user parameters", () => {
    const doc = addDesign(
      newDoc(),
      {
        params: [{ name: "width", expression: "20 mm", unit: "mm" }],
        sketches: [{ name: "Base", sketch: sized("d1", "width") }],
      },
      { import: "imp", sketches: ["s1"] },
    );
    expect(doc.features.map((f) => [f.type, f.name])).toEqual([["sketch", "Base"]]);
    const sketch = doc.features[0] as SketchFeature;
    expect(sketch.id).toBe("s1");
    expect(sketch.sketch.id).toBe("s1");
    expect(sketch.sketch.dimensions[0]).toMatchObject({ name: "d1", expression: "width" });
    expect(doc.params?.map((p) => [p.name, p.expression])).toEqual([["width", "20 mm"]]);
  });

  it("renames a parameter or size the model already has, and the expressions that use it", () => {
    let doc = addParam(newDoc(), { name: "width", expression: "5 mm" });
    doc = addDesign(doc, { params: [], sketches: [{ name: "Mine", sketch: sized("d1", "8 mm") }] }, { import: "", sketches: ["mine"] });
    doc = addDesign(
      doc,
      {
        params: [
          { name: "width", expression: "20 mm", unit: "mm" },
          { name: "depth", expression: "width / 2 + d1", unit: "mm" },
        ],
        sketches: [{ name: "Base", sketch: sized("d1", "width + 1 mm") }],
      },
      { import: "imp", sketches: ["s1"] },
    );
    expect(doc.params?.map((p) => [p.name, p.expression])).toEqual([
      ["width", "5 mm"],
      ["width_2", "20 mm"],
      ["depth", "width_2 / 2 + d1_2"],
    ]);
    const base = doc.features.find((f) => f.id === "s1") as SketchFeature;
    expect(base.sketch.dimensions[0]).toMatchObject({ name: "d1_2", expression: "width_2 + 1 mm" });
  });

  it("gives a second sketch of the same name a number", () => {
    const doc = addDesign(
      newDoc(),
      {
        params: [],
        sketches: [
          { name: "Sketch1", sketch: sized("d1", "20") },
          { name: "Sketch1", sketch: sized("d2", "20") },
        ],
      },
      { import: "imp", sketches: ["a", "b"] },
    );
    expect(doc.features.map((f) => f.name)).toEqual(["Sketch1", "Sketch1 (2)"]);
  });
});
