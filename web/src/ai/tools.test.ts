import { describe, expect, it } from "vitest";
import { build, newDoc, paramScope, type ModelDoc } from "@bettercad/kernel/document";
import { TOOLS, describeModel, runTool } from "./tools";

const run = (doc: ModelDoc, name: string, input: unknown) => {
  const out = runTool(doc, name, input);
  expect(out.error, out.result).toBeFalsy();
  return out;
};

describe("Ask AI tools", () => {
  it("describes every tool with an object schema", () => {
    for (const t of TOOLS) {
      expect(t.input_schema.type).toBe("object");
      expect(t.description.length).toBeGreaterThan(10);
    }
    expect(new Set(TOOLS.map((t) => t.name)).size).toBe(TOOLS.length);
  });

  it("adds a sized, placed shape as one timeline step", () => {
    const out = run(newDoc(), "add_shape", { shape: "box", name: "Base plate", size: { x: 60, y: 40, z: 4 }, position: { x: 0, y: 0, z: 0 } });
    expect(out.doc.features).toHaveLength(1);
    expect(out.doc.features[0]!.name).toBe("Base plate");
    const part = build(out.doc).parts[0]!;
    expect(part).toMatchObject({ name: "Base plate", kind: "box", size: { x: 60, y: 40, z: 4 }, position: { x: 0, y: 0, z: 0 } });
    expect(out.made).toEqual([part.id]);
    expect(out.result).toMatch(/Added Base plate/);
  });

  it("cuts holes with a group", () => {
    let doc = run(newDoc(), "add_shape", { shape: "box", name: "Plate", size: { x: 60, y: 40, z: 4 } }).doc;
    doc = run(doc, "add_shape", { shape: "cylinder", name: "Hole", size: { x: 3.4, y: 3.4, z: 6 }, position: { x: 25, y: 15, z: -1 }, hole: true }).doc;
    const parts = build(doc).parts;
    expect(parts.find((p) => p.name === "Hole")!.hole).toBe(true);
    const out = run(doc, "group", { bodies: ["Plate", "hole"] });
    expect(out.doc.features.at(-1)).toMatchObject({ type: "combine", mode: "group" });
    expect(build(out.doc).parts.map((p) => p.name)).toEqual(["Plate"]);
  });

  it("uses parameters in sizes, so changing one changes the model", () => {
    let doc = run(newDoc(), "set_parameter", { name: "width", value: 50 }).doc;
    doc = run(doc, "add_shape", { shape: "box", name: "Bar", size: { x: "width + 10", y: 10, z: 5 } }).doc;
    expect(build(doc).parts[0]!.size.x).toBe(60);
    doc = run(doc, "set_parameter", { name: "width", value: "80" }).doc;
    expect(paramScope(doc).width).toBe(80);
    expect(build(doc).parts[0]!.size.x).toBe(90);
  });

  it("moves, resizes, colours, renames, copies and deletes by name or id", () => {
    let doc = run(newDoc(), "add_shape", { shape: "cylinder", name: "Post" }).doc;
    const id = build(doc).parts[0]!.id;
    doc = run(doc, "move_bodies", { bodies: [id], position: { x: 10, y: 20, z: 0 } }).doc;
    doc = run(doc, "resize_bodies", { bodies: ["Post"], size: { z: 50 } }).doc;
    doc = run(doc, "set_colour", { bodies: ["Post"], colour: "#FF8800" }).doc;
    doc = run(doc, "rename", { body: "Post", name: "Mast" }).doc;
    const p = build(doc).parts[0]!;
    expect(p).toMatchObject({ name: "Mast", position: { x: 10, y: 20, z: 0 }, colour: "#ff8800" });
    expect(p.size.z).toBe(50);
    const copied = run(doc, "duplicate", { bodies: ["Mast"] });
    expect(build(copied.doc).parts).toHaveLength(2);
    expect(build(run(copied.doc, "delete_bodies", { bodies: ["Mast"] }).doc).parts).toHaveLength(1);
  });

  it("patterns bodies", () => {
    const doc = run(newDoc(), "add_shape", { shape: "box", name: "Tooth", size: { x: 5, y: 5, z: 5 } }).doc;
    const out = run(doc, "pattern", { bodies: ["Tooth"], kind: "rect", dir1: "x", count1: 4, spacing1: 10 });
    expect(build(out.doc).parts).toHaveLength(4);
    expect(out.made).toHaveLength(3);
  });

  it("explains a bad call instead of throwing, and leaves the model alone", () => {
    const doc = newDoc();
    for (const [name, input] of [
      ["move_bodies", { bodies: ["Nothing"], position: { x: 1 } }],
      ["add_shape", { shape: "gear" }],
      ["add_shape", { shape: "box", size: { x: -1 } }],
      ["add_shape", { shape: "box", size: { x: "nope + 1" } }],
      ["group", { bodies: [] }],
      ["set_parameter", { name: "2bad", value: 1 }],
      ["fly", {}],
    ] as const) {
      const out = runTool(doc, name, input);
      expect(out.error, name).toBe(true);
      expect(out.doc).toBe(doc);
      expect(out.result.length).toBeGreaterThan(5);
    }
  });

  it("describes the model for the AI", () => {
    expect(describeModel(newDoc())).toMatch(/No bodies yet/);
    let doc = run(newDoc(), "set_parameter", { name: "wall", value: 2 }).doc;
    doc = run(doc, "add_shape", { shape: "box", name: "Case", size: { x: 30, y: 20, z: 10 } }).doc;
    const text = describeModel(doc);
    expect(text).toMatch(/Case \(id .+\): box, 30 × 20 × 10 mm, base at 0, 0, 0/);
    expect(text).toMatch(/wall = 2 \(2\) mm/);
    expect(text).toMatch(/Timeline \(1 step\): Case/);
  });
  it("shares a plan without changing the model", () => {
    const doc = newDoc();
    const shown = runTool(doc, "plan", { steps: ["Base", " ", "Lid"] });
    expect(shown.doc).toBe(doc);
    expect(shown.plan).toEqual({ steps: ["Base", "Lid"], done: undefined });
    expect(runTool(doc, "plan", { done: [1] }).plan).toEqual({ steps: undefined, done: [1] });
    expect(runTool(doc, "plan", {}).error).toBe(true);
  });
});
