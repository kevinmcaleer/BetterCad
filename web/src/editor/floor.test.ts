import { describe, expect, it } from "vitest";
import { floorGap } from "./floor";

describe("floorGap", () => {
  it("is the lowest part's lowest point", () => {
    expect(floorGap([12, 4.5, null])).toBe(4.5);
  });
  it("is negative under the floor", () => {
    expect(floorGap([-3, 2])).toBe(-3);
  });
  it("is 0 on the floor and null with nothing showing", () => {
    expect(floorGap([0.0002])).toBe(0);
    expect(floorGap([null])).toBeNull();
  });
});
