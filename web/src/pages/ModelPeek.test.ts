import { componentRows, factChips } from "./ModelPeek";

describe("model peek facts", () => {
  it("lists components under their parents, and a loop of parents at the top rather than not at all", () => {
    const rows = componentRows([
      { id: "a", name: "Chassis" },
      { id: "b", name: "Wheel", parent: "a" },
      { id: "x", name: "Loop 1", parent: "y" },
      { id: "y", name: "Loop 2", parent: "x" },
      { id: "m", name: "Servo", inserted: true },
    ]);
    expect(rows.map((r) => [r.name, r.depth])).toEqual([
      ["Chassis", 0],
      ["Wheel", 1],
      ["Servo", 0],
      ["Loop 1", 0],
      ["Loop 2", 0],
    ]);
    expect(rows.find((r) => r.name === "Servo")?.inserted).toBe(true);
  });

  it("names only the facts a model has, one or many", () => {
    expect(factChips({ components: [], component_count: 1, steps: 2, sketches: 0, joints: 1, params: 0, drawings: 3, electronics: 0 })).toEqual([
      "1 component",
      "2 steps",
      "1 joint",
      "3 drawings",
    ]);
  });
});
