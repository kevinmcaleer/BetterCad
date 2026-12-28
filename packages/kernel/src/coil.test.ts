import { describe, expect, it } from "vitest";
import { coilPitch, coilPoint, coilProblem, type CoilSpec } from "./coil";

const spring: CoilSpec = {
  frame: { origin: [0, 0, 0], normal: [0, 0, 1], x: [1, 0, 0] },
  diameter: 20,
  turns: 3,
  height: 15,
  section: "circle",
  size: 2,
  hand: "right",
};

describe("Coil (#1073)", () => {
  it("accepts a spring whose turns sit apart", () => {
    expect(coilProblem(spring)).toBeNull();
    expect(coilPitch(spring)).toBe(5);
  });

  it("says what to change when the sizes can't make a coil", () => {
    expect(coilProblem({ ...spring, diameter: 0 })).toMatch(/diameter more than 0 mm/);
    expect(coilProblem({ ...spring, turns: 0 })).toMatch(/more than 0 turns/);
    expect(coilProblem({ ...spring, size: 0 })).toMatch(/size more than 0 mm/);
    expect(coilProblem({ ...spring, size: 20 })).toMatch(/as wide as the coil/);
    expect(coilProblem({ ...spring, turns: 201, height: 2000 })).toMatch(/200 turns/);
    expect(coilProblem({ ...spring, height: 3 })).toMatch(/overlap: they are 1 mm apart/);
  });

  it("starts on +x and winds right-handed up the axis", () => {
    const a = coilPoint(spring, 0);
    const b = coilPoint(spring, 1 / 12);
    expect(a[0]).toBeCloseTo(10);
    expect(a[2]).toBeCloseTo(0);
    expect(b[1]).toBeCloseTo(10);
    expect(b[2]).toBeCloseTo(1.25);
    expect(coilPoint({ ...spring, hand: "left" }, 1 / 12)[1]).toBeCloseTo(-10);
  });
});
