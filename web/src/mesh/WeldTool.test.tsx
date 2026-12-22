import { createRef } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { addPart, newDoc, type Part } from "../state/document";
import type { View3DHandle } from "../viewport/View3D";
import { WeldTool, weldRefusal } from "./WeldTool";

const mesh = { id: "m", name: "bracket", imported: { mesh: true } } as unknown as Part;
const box = { id: "b", name: "Box 1" } as Part;

function open(first: string | null) {
  const view = createRef<View3DHandle>() as { current: View3DHandle | null };
  view.current = { engine: () => ({ setInput: vi.fn(), showHover: vi.fn(), pick: vi.fn() }) } as unknown as View3DHandle;
  const x = { record: vi.fn(), say: vi.fn(), onHelp: vi.fn(), onClose: vi.fn() };
  render(<WeldTool parts={[mesh, box]} first={first} view={view} {...x} />);
  return x;
}

describe("Weld panel (#865)", () => {
  it("asks for a mesh, and will not run without one", () => {
    const x = open(null);
    expect(screen.getByText("Click a mesh")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "OK" })).toHaveAttribute("aria-disabled", "true");
    expect(x.onHelp).toHaveBeenLastCalledWith("Click a mesh to weld.");
  });
  it("records a Weld step with the distance, says so and closes", () => {
    const x = open("m");
    expect(screen.getByText("bracket")).toBeInTheDocument();
    const within = screen.getByRole("textbox", { name: /Within/ });
    expect(within).toHaveValue("0.01");
    fireEvent.change(within, { target: { value: "0.05" } });
    fireEvent.blur(within);
    fireEvent.click(screen.getByRole("button", { name: "OK" }));
    expect(x.record).toHaveBeenCalledWith(expect.any(Function), "Weld");
    const doc = x.record.mock.calls[0]![0](addPart(newDoc(), "box", "m"), undefined);
    expect(doc.features.at(-1)).toMatchObject({ type: "weld", part: "m", size: 0.05 });
    expect(x.say).toHaveBeenCalledWith("Welded bracket: corners within 0.05 mm are one");
    expect(x.onClose).toHaveBeenCalled();
  });
  it("says why a body can't be welded", () => {
    expect(weldRefusal(box)).toBe("Box 1 is not a mesh. Use Tessellate on it first");
    expect(weldRefusal(mesh)).toBeNull();
  });
});
