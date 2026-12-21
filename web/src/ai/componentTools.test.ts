import { beforeAll, describe, expect, it } from "vitest";
import { Solver } from "@bettercad/sketch/solver";
import { build, newDoc, type ModelDoc } from "@bettercad/kernel/document";
import { SYSTEM_PROMPT, TOOLS, describeModel, runTool } from "./tools";

let solver: Solver;
beforeAll(async () => {
  solver = await Solver.load();
});

const run = (doc: ModelDoc, name: string, input: unknown) => {
  const out = runTool(doc, name, input, solver);
  expect(out.error, out.result).toBeFalsy();
  return out;
};
const idIn = (result: string) => /Its id is (\S+?)\./.exec(result)![1]!;

describe("Ask AI components", () => {
  it("offers components to every tool that makes a sketch or body", () => {
    for (const name of ["add_sketch", "extrude", "revolve", "add_shape"]) {
      const t = TOOLS.find((x) => x.name === name)!;
      expect(t.input_schema.properties).toHaveProperty("component");
    }
    expect(TOOLS.map((t) => t.name)).toEqual(expect.arrayContaining(["add_component", "move_to_component"]));
    expect(SYSTEM_PROMPT).toMatch(/nest sub-assemblies/);
  });

  it("builds a nested assembly with each part's sketch and body inside its component", () => {
    let doc = newDoc();
    let out = run(doc, "add_component", { name: "Rover" });
    doc = out.doc;
    const rover = idIn(out.result);
    out = run(doc, "add_component", { name: "Chassis", parent: rover });
    doc = out.doc;
    const chassis = idIn(out.result);
    out = run(doc, "add_component", { name: "Left wheel", parent: "rover" });
    doc = out.doc;
    expect(out.result).toMatch(/Made component Left wheel in Rover/);

    doc = run(doc, "add_sketch", {
      name: "Chassis outline",
      plane: "XY",
      component: chassis,
      shapes: [{ type: "rectangle", centre: { x: 0, y: 0 }, width: 80, height: 50 }],
    }).doc;
    out = run(doc, "extrude", { sketch: "Chassis outline", distance: 4, name: "Chassis plate", component: "Chassis" });
    doc = out.doc;
    expect(out.result).toMatch(/In Chassis\./);

    doc = run(doc, "add_sketch", {
      name: "Wheel outline",
      plane: "XZ",
      component: "Left wheel",
      shapes: [{ type: "circle", centre: { x: 0, y: 20 }, diameter: 40 }],
    }).doc;
    doc = run(doc, "extrude", { sketch: "Wheel outline", distance: 8, name: "Wheel", component: "Left wheel" }).doc;

    const b = build(doc);
    const comp = (n: string) => b.components.find((c) => c.name === n)!;
    expect(comp("Chassis").parent).toBe(rover);
    expect(comp("Left wheel").parent).toBe(rover);
    expect(comp("Rover").parent).toBeUndefined();
    expect(b.parts.find((p) => p.name === "Chassis plate")!.link).toBe(chassis);
    expect(b.parts.find((p) => p.name === "Wheel")!.link).toBe(comp("Left wheel").id);
    expect(b.sketches.find((s) => s.name === "Chassis outline")!.component).toBe(chassis);

    const text = describeModel(doc);
    expect(text).toMatch(/Components \(3\):\n- Rover \(id \S+\): empty\n {2}- Chassis \(id \S+\): bodies Chassis plate; sketches Chassis outline/);
  });

  it("moves bodies made earlier into a component, and back to the model", () => {
    let doc = run(newDoc(), "add_shape", { shape: "sphere", name: "Ball" }).doc;
    let out = run(doc, "add_component", { name: "Caster", bodies: ["Ball"] });
    doc = out.doc;
    expect(build(doc).parts[0]!.link).toBe(idIn(out.result));
    doc = run(doc, "add_component", { name: "Base" }).doc;
    out = run(doc, "move_to_component", { items: ["Caster"], component: "Base" });
    expect(build(out.doc).components.find((c) => c.name === "Caster")!.parent).toBe(build(out.doc).components.find((c) => c.name === "Base")!.id);
    out = run(out.doc, "move_to_component", { items: ["Ball"], component: "model" });
    expect(build(out.doc).parts[0]!.link).toBeUndefined();
  });

  it("tells the AI when a component doesn't exist, and changes nothing", () => {
    const doc = newDoc();
    const out = runTool(doc, "add_sketch", { plane: "XY", component: "Gearbox", shapes: [{ type: "circle", centre: { x: 0, y: 0 }, diameter: 10 }] }, solver);
    expect(out.error).toBe(true);
    expect(out.result).toMatch(/no component called Gearbox/);
    expect(out.doc).toBe(doc);
    expect(runTool(doc, "move_to_component", { items: ["x"], component: "Gearbox" }).error).toBe(true);
  });
});
