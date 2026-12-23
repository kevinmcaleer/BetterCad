import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { BodyMesh } from "@bettercad/kernel";
import { CurvatureTool, curvatureSummary } from "./CurvatureTool";

/** A ball of radius r with its true normals, as a drawn body. */
function ball(r: number): BodyMesh {
  const pos: number[] = [];
  const idx: number[] = [];
  const bands = 16;
  const slices = 32;
  for (let i = 0; i <= bands; i++) {
    const t = (i / bands) * Math.PI;
    for (let j = 0; j <= slices; j++) {
      const p = (j / slices) * 2 * Math.PI;
      pos.push(r * Math.sin(t) * Math.cos(p), r * Math.sin(t) * Math.sin(p), r * Math.cos(t));
    }
  }
  const w = slices + 1;
  for (let i = 0; i < bands; i++)
    for (let j = 0; j < slices; j++) {
      const a = i * w + j;
      if (i > 0) idx.push(a, a + w, a + 1);
      if (i < bands - 1) idx.push(a + 1, a + w, a + w + 1);
    }
  const positions = Float32Array.from(pos);
  return { positions, normals: positions.map((v) => v / r), indices: Uint32Array.from(idx) } as unknown as BodyMesh;
}

describe("Curvature map (#902)", () => {
  it("says the tightest radius of a ball when nothing is tighter than the limit", () => {
    const onValues = vi.fn();
    render(<CurvatureTool bodies={[{ id: "b", mesh: ball(8) }]} onValues={onValues} onClose={() => {}} />);
    expect(screen.getByRole("status")).toHaveTextContent(/^Nothing curves tighter than 2 mm\. The tightest curve is about (7\.\d|8|8\.\d) mm in radius\.$/);
    const tint = onValues.mock.calls.at(-1)![0] as Map<string, Float32Array>;
    // A faint tint all over: gentler than the limit.
    expect(Math.max(...tint.get("b")!)).toBeLessThan(0.3);
  });

  it("marks the ball when the radius is raised past its own, and takes the tint off when it closes", () => {
    const onValues = vi.fn();
    const { unmount } = render(<CurvatureTool bodies={[{ id: "b", mesh: ball(8) }]} onValues={onValues} onClose={() => {}} />);
    const radius = screen.getByRole("textbox", { name: /Tighter than/ });
    fireEvent.change(radius, { target: { value: "10" } });
    fireEvent.keyDown(radius, { key: "Enter" });
    expect(screen.getByRole("status")).toHaveTextContent(/in 1 area curves tighter than 10 mm: (99|100)% of the surface\./);
    fireEvent.click(screen.getByRole("button", { name: "Gauss" }));
    expect(screen.getByRole("status")).toHaveTextContent(/curves tighter than 10 mm/);
    unmount();
    expect(onValues).toHaveBeenLastCalledWith(null);
  });

  it("puts each case in plain words", () => {
    expect(curvatureSummary(0, 0, 0, Infinity, 2)).toBe("Nothing here to check. Show a body first.");
    expect(curvatureSummary(0, 0, 2400, Infinity, 2)).toBe("Nothing here curves: every face is flat.");
    expect(curvatureSummary(120, 2, 2400, 0.52, 2)).toBe(
      "120 mm² in 2 areas curves tighter than 2 mm: 5% of the surface. The tightest is about 0.5 mm in radius.",
    );
  });
});
