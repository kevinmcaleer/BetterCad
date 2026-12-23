import { describe, expect, it } from "vitest";
import { rebuildNote } from "./rebuildNote";

describe("what the view says while the model is rebuilt", () => {
  it("counts the steps when the kernel has sent a count", () => {
    expect(rebuildNote([3, 12])).toBe("Rebuilding 3 of 12 steps");
  });
  it("says only that it is rebuilding while one slow step has sent no count", () => {
    expect(rebuildNote([0, 0])).toBe("Rebuilding the model");
  });
});
