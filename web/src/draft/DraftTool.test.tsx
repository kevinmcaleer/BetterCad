import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { BodyMesh } from "@bettercad/kernel";
import { DraftTool, draftSummary } from "./DraftTool";

/** A 20 mm box, 10 mm tall, drawn two triangles a side. */
function box(): BodyMesh {
  const p = [
    [-10, -10, 0],
    [10, -10, 0],
    [10, 10, 0],
    [-10, 10, 0],
    [-10, -10, 10],
    [10, -10, 10],
    [10, 10, 10],
    [-10, 10, 10],
  ];
  const quads = [
    [0, 3, 2, 1],
    [4, 5, 6, 7],
    [0, 1, 5, 4],
    [1, 2, 6, 5],
    [2, 3, 7, 6],
    [3, 0, 4, 7],
  ];
  const positions: number[] = [];
  for (const [a, c, d, e] of quads) for (const i of [a!, c!, d!, a!, d!, e!]) positions.push(...p[i]!);
  const n = positions.length / 3;
  return {
    positions: Float32Array.from(positions),
    normals: new Float32Array(n * 3),
    indices: Uint32Array.from({ length: n }, (_v, i) => i),
    faceTris: Uint32Array.from([0, 2, 4, 6, 8, 10, 12]),
    faceVerts: Uint32Array.from([0, 6, 12, 18, 24, 30, 36]),
    edgePositions: new Float32Array(0),
    edgeSegs: new Uint32Array(1),
    vertices: new Float32Array(0),
  };
}

describe("Draft analysis (#903)", () => {
  it("says how much of a straight box has no draft, and tints it", () => {
    const onValues = vi.fn();
    render(<DraftTool bodies={[{ id: "b", mesh: box() }]} onValues={onValues} onClose={() => {}} />);
    expect(screen.getByRole("status")).toHaveTextContent("800 mm² in 1 area has under 3° of draft: 50% of the surface. Those faces are tinted.");
    const tint = onValues.mock.calls.at(-1)![0] as Map<string, Float32Array>;
    expect(Math.max(...tint.get("b")!)).toBeCloseTo(1, 5);
  });

  it("follows the pull direction and the angle, and takes the tint off when it closes", () => {
    const onValues = vi.fn();
    const { unmount } = render(<DraftTool bodies={[{ id: "b", mesh: box() }]} onValues={onValues} onClose={() => {}} />);
    expect(screen.getByRole("group", { name: "Pull along" }).querySelector("[aria-pressed=true]")).toHaveTextContent("Z");
    // Pulled along X, the ends and two walls run along the pull: 400 + 400 + 200 + 200.
    fireEvent.click(screen.getByRole("button", { name: "X" }));
    expect(screen.getByRole("status")).toHaveTextContent("1,200 mm² in 1 area has under 3° of draft: 75% of the surface.");
    const angle = screen.getByRole("textbox", { name: /At least/ });
    fireEvent.change(angle, { target: { value: "5" } });
    fireEvent.keyDown(angle, { key: "Enter" });
    expect(screen.getByRole("status")).toHaveTextContent("under 5° of draft");
    unmount();
    expect(onValues).toHaveBeenLastCalledWith(null);
  });

  it("says so when every face has draft, or there is nothing to check", () => {
    expect(draftSummary(0, 0, 1600, 5.71, 3)).toBe("Every face has at least 3° of draft. The least is 5.7°.");
    expect(draftSummary(0, 0, 0, 90, 3)).toBe("Nothing here to check. Show a body first.");
  });
});
