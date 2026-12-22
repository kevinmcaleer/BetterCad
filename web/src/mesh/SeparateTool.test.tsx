import { createRef } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { addPart, newDoc, type Part } from "../state/document";
import type { KernelView } from "../kernel/useKernel";
import type { View3DHandle } from "../viewport/View3D";
import { SeparateTool } from "./SeparateTool";

const kit = { id: "m", name: "kit" } as Part;

function open(first: string | null, shells: number | Error) {
  const view = createRef<View3DHandle>() as { current: View3DHandle | null };
  view.current = { engine: () => ({ setInput: vi.fn(), showHover: vi.fn(), pick: vi.fn() }) } as unknown as View3DHandle;
  const x = { record: vi.fn(), say: vi.fn(), onHelp: vi.fn(), onClose: vi.fn() };
  const answer = shells instanceof Error ? Promise.reject(shells) : Promise.resolve({ shells });
  const call = vi.fn(() => Object.assign(answer, { cancel: vi.fn() })) as unknown as KernelView["call"];
  render(<SeparateTool doc={newDoc()} at={undefined} parts={[kit]} first={first} call={call} view={view} {...x} />);
  return { ...x, call };
}

describe("Separate panel (#893)", () => {
  it("asks for a body, and will not run without one", () => {
    const x = open(null, 3);
    expect(screen.getByText("Click a body")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "OK" })).toHaveAttribute("aria-disabled", "true");
    expect(x.onHelp).toHaveBeenLastCalledWith("Click a body made of separate pieces.");
    expect(x.call).not.toHaveBeenCalled();
  });
  it("counts the pieces first, then records one Separate step for them all", async () => {
    const x = open("m", 3);
    expect(await screen.findByText("3")).toBeInTheDocument();
    expect(x.call).toHaveBeenCalledWith("check", expect.objectContaining({ body: "m" }));
    fireEvent.click(screen.getByRole("button", { name: "OK" }));
    expect(x.record).toHaveBeenCalledWith(expect.any(Function), "Separate");
    const doc = x.record.mock.calls[0]![0](addPart(newDoc(), "box", "m"), undefined);
    expect(doc.features.at(-1)).toMatchObject({ type: "separate", part: "m" });
    expect(doc.features.at(-1).bodies).toHaveLength(2);
    expect(x.say).toHaveBeenCalledWith("Separated kit into 3 bodies");
    expect(x.onClose).toHaveBeenCalled();
  });
  it("says so when the body is one piece, and points to Split body", async () => {
    open("m", 1);
    expect(await screen.findByText(/kit is one piece, so there is nothing to separate/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "OK" })).toHaveAttribute("aria-disabled", "true");
  });
  it("says why when the pieces can't be counted", async () => {
    open("m", new Error("That body is gone."));
    expect(await screen.findByText("That body is gone.")).toBeInTheDocument();
    expect(screen.getByText("Not counted")).toBeInTheDocument();
  });
});
