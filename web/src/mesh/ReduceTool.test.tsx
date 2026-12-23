import { createRef } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { addPart, newDoc, type Part } from "../state/document";
import type { View3DHandle } from "../viewport/View3D";
import { ReduceTool, reduceRefusal } from "./ReduceTool";

const mesh = { id: "m", name: "bracket", imported: { mesh: true, skin: true } } as unknown as Part;
const box = { id: "b", name: "Box 1" } as Part;

function open(first: string | null, bodies?: Map<string, { mesh: { indices: { length: number } } }>) {
  const view = createRef<View3DHandle>() as { current: View3DHandle | null };
  view.current = { engine: () => ({ setInput: vi.fn(), showHover: vi.fn(), pick: vi.fn() }) } as unknown as View3DHandle;
  const x = { record: vi.fn(), say: vi.fn(), onHelp: vi.fn(), onClose: vi.fn() };
  render(<ReduceTool parts={[mesh, box]} bodies={bodies} first={first} view={view} {...x} />);
  return x;
}

describe("Reduce panel (#888)", () => {
  it("asks for a mesh, and will not run without one", () => {
    const x = open(null);
    expect(screen.getByText("Click a mesh")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "OK" })).toHaveAttribute("aria-disabled", "true");
    expect(x.onHelp).toHaveBeenLastCalledWith("Click a mesh to thin.");
  });
  it("does not take a body that is no mesh, even when it was selected", () => {
    open("b");
    expect(screen.getByText("Click a mesh")).toBeInTheDocument();
  });
  it("records a Reduce step with the share to keep, says so and closes", () => {
    const x = open("m");
    expect(screen.getByText("bracket")).toBeInTheDocument();
    const keep = screen.getByRole("textbox", { name: /Keep/ });
    expect(keep).toHaveValue("50");
    fireEvent.change(keep, { target: { value: "20" } });
    fireEvent.blur(keep);
    fireEvent.click(screen.getByRole("button", { name: "OK" }));
    expect(x.record).toHaveBeenCalledWith(expect.any(Function), "Reduce");
    const doc = x.record.mock.calls[0]![0](addPart(newDoc(), "box", "m"), undefined);
    expect(doc.features.at(-1)).toMatchObject({ type: "reduce", part: "m", size: 20 });
    expect(x.say).toHaveBeenCalledWith("Thinned bracket to 20% of its triangles");
    expect(x.onClose).toHaveBeenCalled();
  });
  it("counts the triangles now and about how many will be left", () => {
    open("m", new Map([["m", { mesh: { indices: { length: 92_064 * 3 } } }]]));
    expect(screen.getByRole("status")).toHaveTextContent("92,064 now, about 46,000 after");
    const keep = screen.getByRole("textbox", { name: /Keep/ });
    fireEvent.change(keep, { target: { value: "20" } });
    fireEvent.blur(keep);
    expect(screen.getByRole("status")).toHaveTextContent("92,064 now, about 18,000 after");
  });
  it("says why a body can't be used, and takes a mesh whatever steps it has had", () => {
    expect(reduceRefusal(box)).toBe("Box 1 is not a mesh. Use Tessellate on it first");
    expect(reduceRefusal({ ...box, ops: [{ op: "tessellate", feature: "f" }] } as unknown as Part)).toBeNull();
    expect(reduceRefusal({ ...mesh, ops: [{ op: "closeHoles", feature: "f" }] } as unknown as Part)).toBeNull();
  });
});
