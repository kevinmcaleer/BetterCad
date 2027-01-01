import { addLink, addPart, build, newDoc } from "../state/document";
import { describe, expect, it } from "vitest";
import { groupName } from "./useViewport";

describe("groupName", () => {
  const doc = addLink(addPart(addPart(addPart(newDoc(), "box", "a"), "box", "b"), "box", "c"), ["a", "b"], "W");
  const parts = build(doc).parts;
  it("names a whole component by its name", () => {
    expect(groupName(doc, parts, ["a", "b"])).toBe(doc.features.find((f) => f.id === "W")!.name);
  });
  it("counts parts that are not one whole component", () => {
    expect(groupName(doc, parts, ["a", "c"])).toBe("2 parts");
  });
});
