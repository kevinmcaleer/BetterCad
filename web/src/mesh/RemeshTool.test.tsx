import { createRef } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { addPart, newDoc, type Part } from "../state/document";
import type { View3DHandle } from "../viewport/View3D";
import { RemeshTool, remeshRefusal } from "./RemeshTool";

const mesh = { id: "m", name: "bracket", imported: { mesh: true } } as unknown as Part;
const box = { id: "b", name: "Box 1" } as Part;

function open(first: string | null) {
  const view = createRef<View3DHandle>() as { current: View3DHandle | null };
  view.current = { engine: () => ({ setInput: vi.fn(), showHover: vi.fn(), pick: vi.fn() }) } as unknown as View3DHandle;
  const x = { record: vi.fn(), say: vi.fn(), onHelp: vi.fn(), onClose: vi.fn() };
  render(<RemeshTool parts={[mesh, box]} first={first} view={view} {...x} />);
  return x;
}

describe("Remesh panel (#889)", () => {
  it("asks for a mesh, and will not run without one", () => {
    const x = open(null);
    expect(screen.getByText("Click a mesh")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "OK" })).toHaveAttribute("aria-disabled", "true");
    expect(x.onHelp).toHaveBeenLastCalledWith("Click a mesh to rebuild.");
  });
  it("records a Remesh step with the edge length, says so and closes", () => {
    const x = open("m");
    const edge = screen.getByRole("textbox", { name: /Edge/ });
    expect(edge).toHaveValue("2");
    fireEvent.change(edge, { target: { value: "1.5" } });
    fireEvent.blur(edge);
    fireEvent.click(screen.getByRole("button", { name: "OK" }));
    expect(x.record).toHaveBeenCalledWith(expect.any(Function), "Remesh");
    const doc = x.record.mock.calls[0]![0](addPart(newDoc(), "box", "m"), undefined);
    expect(doc.features.at(-1)).toMatchObject({ type: "remesh", part: "m", size: 1.5 });
    expect(x.say).toHaveBeenCalledWith("Rebuilt bracket in even triangles, edges about 1.5 mm");
    expect(x.onClose).toHaveBeenCalled();
  });
  it("says why a body can't be rebuilt", () => {
    expect(remeshRefusal(box)).toBe("Box 1 is not a mesh. Use Tessellate on it first");
    expect(remeshRefusal(mesh)).toBeNull();
  });
});
