import { describe, expect, it } from "vitest";
import type { ModelDoc } from "../state/document";
import { componentBodies } from "./boardBits";

const doc = (parts: string[], board = true) =>
  ({ features: board ? [{ id: "b1", type: "board" }] : [], electronics: { parts: parts.map((id) => ({ id })) } }) as unknown as Pick<
    ModelDoc,
    "features" | "electronics"
  >;
const bodies = (...ids: string[]) => ids.map((id) => ({ id }));

describe("the board's component bodies (#1083)", () => {
  it("are the part bodies of the Board step, not the board, its host or anything else in the model", () => {
    const all = bodies("b1/board", "b1/host", "b1/u1", "b1/j1", "b1/j1.1", "b1/j10", "box");
    expect(componentBodies(doc(["u1", "j1"]), all)).toEqual(["b1/u1", "b1/j1", "b1/j1.1"]);
  });

  it("are none when the model has no Board step or the design has no parts", () => {
    expect(componentBodies(doc(["u1"], false), bodies("b1/u1"))).toEqual([]);
    expect(componentBodies(doc([]), bodies("b1/board"))).toEqual([]);
  });
});
