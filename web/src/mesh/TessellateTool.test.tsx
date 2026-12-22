import { createRef } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { addPart, newDoc, type Part } from "../state/document";
import type { View3DHandle } from "../viewport/View3D";
import { TessellateTool, tessellateRefusal } from "./TessellateTool";

const mesh = { id: "m", name: "bracket", imported: { mesh: true } } as unknown as Part;
const box = { id: "b", name: "Box 1" } as Part;

function open(first: string | null) {
  const view = createRef<View3DHandle>() as { current: View3DHandle | null };
  view.current = { engine: () => ({ setInput: vi.fn(), showHover: vi.fn(), pick: vi.fn() }) } as unknown as View3DHandle;
  const x = { record: vi.fn(), say: vi.fn(), onHelp: vi.fn(), onClose: vi.fn() };
  render(<TessellateTool parts={[mesh, box]} first={first} view={view} {...x} />);
  return x;
}

describe("Tessellate panel (#896)", () => {
  it("asks for a body, and will not run without one", () => {
    const x = open(null);
    expect(screen.getByText("Click a body")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "OK" })).toHaveAttribute("aria-disabled", "true");
    expect(x.onHelp).toHaveBeenLastCalledWith("Click a body to make a mesh of.");
  });
  it("does not take a body that is already a mesh, even when it was selected", () => {
    open("m");
    expect(screen.getByText("Click a body")).toBeInTheDocument();
    expect(tessellateRefusal(mesh)).toBe("bracket is already a mesh");
    expect(tessellateRefusal({ ...box, ops: [{ op: "tessellate", feature: "f" }] } as unknown as Part)).toBe("Box 1 is already a mesh");
    expect(tessellateRefusal(box)).toBeNull();
  });
  it("records a Tessellate step with how close to keep, says so and closes", () => {
    const x = open("b");
    expect(screen.getByText("Box 1")).toBeInTheDocument();
    const within = screen.getByRole("textbox", { name: /Within/ });
    expect(within).toHaveValue("0.1");
    fireEvent.change(within, { target: { value: "0.5" } });
    fireEvent.blur(within);
    fireEvent.click(screen.getByRole("button", { name: "OK" }));
    expect(x.record).toHaveBeenCalledWith(expect.any(Function), "Tessellate");
    const doc = x.record.mock.calls[0]![0](addPart(newDoc(), "box", "b"), undefined);
    expect(doc.features.at(-1)).toMatchObject({ type: "tessellate", part: "b", size: 0.5 });
    expect(x.say).toHaveBeenCalledWith("Made Box 1 a mesh, within 0.5 mm");
    expect(x.onClose).toHaveBeenCalled();
  });
});
