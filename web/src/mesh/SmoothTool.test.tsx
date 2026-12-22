import { createRef } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { addPart, newDoc, type Part } from "../state/document";
import type { View3DHandle } from "../viewport/View3D";
import { SmoothTool, smoothRefusal } from "./SmoothTool";

const mesh = { id: "m", name: "bracket", imported: { mesh: true } } as unknown as Part;
const box = { id: "b", name: "Box 1" } as Part;

function open(first: string | null) {
  const view = createRef<View3DHandle>() as { current: View3DHandle | null };
  view.current = { engine: () => ({ setInput: vi.fn(), showHover: vi.fn(), pick: vi.fn() }) } as unknown as View3DHandle;
  const x = { record: vi.fn(), say: vi.fn(), onHelp: vi.fn(), onClose: vi.fn() };
  render(<SmoothTool parts={[mesh, box]} first={first} view={view} {...x} />);
  return x;
}

describe("Smooth panel (#890)", () => {
  it("asks for a mesh, and will not run without one", () => {
    const x = open(null);
    expect(screen.getByText("Click an imported mesh")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "OK" })).toHaveAttribute("aria-disabled", "true");
    expect(x.onHelp).toHaveBeenLastCalledWith("Click an imported mesh to smooth.");
  });
  it("does not take a body that is no mesh, even when it was selected", () => {
    open("b");
    expect(screen.getByText("Click an imported mesh")).toBeInTheDocument();
  });
  it("records a Smooth step with the strength, says so and closes", () => {
    const x = open("m");
    expect(screen.getByText("bracket")).toBeInTheDocument();
    const strength = screen.getByRole("textbox", { name: /Strength/ });
    expect(strength).toHaveValue("50");
    fireEvent.change(strength, { target: { value: "20" } });
    fireEvent.blur(strength);
    fireEvent.click(screen.getByRole("button", { name: "OK" }));
    expect(x.record).toHaveBeenCalledWith(expect.any(Function), "Smooth");
    const doc = x.record.mock.calls[0]![0](addPart(newDoc(), "box", "m"), undefined);
    expect(doc.features.at(-1)).toMatchObject({ type: "smooth", part: "m", size: 20 });
    expect(x.say).toHaveBeenCalledWith("Smoothed bracket, strength 20%");
    expect(x.onClose).toHaveBeenCalled();
  });
  it("says why a body can't be smoothed, and comes after Reduce without complaint", () => {
    expect(smoothRefusal(box)).toBe("Box 1 is not an imported mesh. Smooth works on STL and 3MF bodies");
    expect(smoothRefusal({ ...mesh, ops: [{ op: "closeHoles", feature: "f" }] } as unknown as Part)).toMatch(
      /has other steps on it\. Smooth comes before them/,
    );
    expect(smoothRefusal({ ...mesh, ops: [{ op: "reduce", feature: "f" }] } as unknown as Part)).toBeNull();
  });
});
