import { fireEvent, render, screen, within } from "@testing-library/react";
import { createRef } from "react";
import { describe, expect, it, vi } from "vitest";
import type { BodyMesh } from "@bettercad/kernel";
import type { View3DHandle } from "../viewport/View3D";
import { ContinuityTool, continuitySummary } from "./ContinuityTool";

/** Two flat faces meeting on the Y axis: one lying flat, the other tipped up by `kink` degrees. */
function fold(kink: number): BodyMesh {
  const t = (kink * Math.PI) / 180;
  const c = Math.cos(t);
  const s = Math.sin(t);
  // Face 0: x from -4 to 0. Face 1: x from 0 to 4, tipped.
  const positions = [-4, 0, 0, 0, 0, 0, 0, 5, 0, -4, 5, 0, 0, 0, 0, 4 * c, 0, 4 * s, 4 * c, 5, 4 * s, 0, 5, 0];
  const normals = [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, -s, 0, c, -s, 0, c, -s, 0, c, -s, 0, c];
  return {
    positions: Float32Array.from(positions),
    normals: Float32Array.from(normals),
    indices: Uint32Array.from([0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7]),
    faceTris: Uint32Array.from([0, 2, 4]),
    faceVerts: Uint32Array.from([0, 4, 8]),
    edgePositions: Float32Array.from([0, 0, 0, 0, 5, 0]),
    edgeSegs: Uint32Array.from([0, 1]),
    vertices: new Float32Array(),
    faceEdgeList: Uint32Array.from([0, 0]),
    faceEdgeStart: Uint32Array.from([0, 1, 2]),
  };
}

const view = () => createRef<View3DHandle>();

describe("Edge continuity (#905)", () => {
  it("counts a kinked edge as touching and says how sharp it is", () => {
    render(<ContinuityTool bodies={[{ id: "b", mesh: fold(30) }]} view={view()} onClose={() => {}} />);
    expect(screen.getByRole("status")).toHaveTextContent("1 edge where faces meet at a kink, the sharpest at 30°.");
    const panel = screen.getByRole("group", { name: "Edge continuity options" });
    expect(within(panel).getByText("1 edge")).toBeInTheDocument();
  });

  it("calls the edge smooth once the kink limit is raised past its angle", () => {
    render(<ContinuityTool bodies={[{ id: "b", mesh: fold(3) }]} view={view()} onClose={() => {}} />);
    expect(screen.getByRole("status")).toHaveTextContent("the sharpest at 3°");
    const limit = screen.getByRole("textbox", { name: /Kink over/ });
    fireEvent.change(limit, { target: { value: "5" } });
    fireEvent.keyDown(limit, { key: "Enter" });
    expect(screen.getByRole("status")).toHaveTextContent("The edge is smooth: its faces meet with no kink.");
  });

  it("puts each case in plain words", () => {
    expect(continuitySummary(null, 0, 0)).toBe("Nothing here to check. Show a body first.");
    expect(continuitySummary(null, 1, 0)).toMatch(/^An imported mesh has no edges of its own to rate\./);
    expect(continuitySummary({ open: 0, touching: 0, tangent: 0, curvature: 0 }, 0, 0)).toBe("This body has no edges between faces.");
    expect(continuitySummary({ open: 2, touching: 12, tangent: 3, curvature: 1 }, 0, 90)).toBe(
      "2 edges open, and 12 edges where faces meet at a kink, the sharpest at 90°. The other 4 edges are smooth.",
    );
    expect(continuitySummary({ open: 0, touching: 0, tangent: 48, curvature: 0 }, 0, 0)).toBe("All 48 edges are smooth: the faces meet with no kink.");
  });

  it("closes from its panel", () => {
    const onClose = vi.fn();
    render(<ContinuityTool bodies={[]} view={view()} onClose={onClose} />);
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(onClose).toHaveBeenCalled();
  });
});
