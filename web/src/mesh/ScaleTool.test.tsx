import { createRef } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { addPart, newDoc, type Part } from "../state/document";
import type { View3DHandle } from "../viewport/View3D";
import { ScaleTool, scaleRefusal } from "./ScaleTool";

const mesh = { id: "m", name: "bracket", imported: { mesh: true } } as unknown as Part;
const box = { id: "b", name: "Box 1" } as Part;

function open(first: string | null) {
  const view = createRef<View3DHandle>() as { current: View3DHandle | null };
  view.current = { engine: () => ({ setInput: vi.fn(), showHover: vi.fn(), pick: vi.fn() }) } as unknown as View3DHandle;
  const x = { record: vi.fn(), say: vi.fn(), onHelp: vi.fn(), onClose: vi.fn() };
  render(<ScaleTool parts={[mesh, box]} first={first} view={view} {...x} />);
  return x;
}

describe("Scale panel (#894)", () => {
  it("asks for a mesh, and will not run without one", () => {
    const x = open(null);
    expect(screen.getByText("Click a mesh")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "OK" })).toHaveAttribute("aria-disabled", "true");
    expect(x.onHelp).toHaveBeenLastCalledWith("Click a mesh to scale.");
  });
  it("opens on inches to millimetres, records a Scale step, says so and closes", () => {
    const x = open("m");
    const size = screen.getByRole("textbox", { name: /Size/ });
    expect(size).toHaveValue("2540");
    fireEvent.change(size, { target: { value: "1000" } });
    fireEvent.blur(size);
    fireEvent.click(screen.getByRole("button", { name: "OK" }));
    expect(x.record).toHaveBeenCalledWith(expect.any(Function), "Scale");
    const doc = x.record.mock.calls[0]![0](addPart(newDoc(), "box", "m"), undefined);
    expect(doc.features.at(-1)).toMatchObject({ type: "scale", part: "m", size: 1000 });
    expect(x.say).toHaveBeenCalledWith("Scaled bracket to 1000% of its size");
    expect(x.onClose).toHaveBeenCalled();
  });
  it("says why a body can't be scaled", () => {
    expect(scaleRefusal(box)).toBe("Box 1 is not a mesh. Use Tessellate on it first");
    expect(scaleRefusal(mesh)).toBeNull();
  });
});
