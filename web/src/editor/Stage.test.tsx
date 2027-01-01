import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { StageBars } from "./Stage";
import { TOOLS } from "./tools";
import type { Viewport } from "./useViewport";

const move = TOOLS.find((t) => t.id === "move")!;
const turn = TOOLS.find((t) => t.id === "turn")!;
const vp = {} as Viewport;

describe("Move and Turn bar", () => {
  it("asks for a part, and says Shift-click adds more", () => {
    render(<StageBars tool={move} onArmTool={() => {}} vp={vp} picked={0} />);
    expect(screen.getByText(/Click a part to put the handles on it\. Shift-click adds more\./)).toBeInTheDocument();
  });

  it("says several picked parts go as one", () => {
    render(<StageBars tool={turn} onArmTool={() => {}} vp={vp} picked={14} />);
    expect(screen.getByText(/Drag a handle to turn the 14 parts as one/)).toBeInTheDocument();
  });

  it("offers the whole component of the one part picked", async () => {
    const pick = vi.fn();
    render(<StageBars tool={move} onArmTool={() => {}} vp={vp} picked={1} component={{ name: "Wardrobe", pick }} />);
    await userEvent.click(screen.getByRole("button", { name: /Whole Wardrobe/ }));
    expect(pick).toHaveBeenCalled();
  });
});
