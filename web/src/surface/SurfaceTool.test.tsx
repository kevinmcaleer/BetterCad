import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { SurfacePanel } from "./SurfaceTool";
import type { SurfaceSession } from "./useSurface";

const session = (c: Partial<SurfaceSession>) =>
  ({
    tool: "offsetSurface",
    part: null,
    partName: null,
    refs: [],
    picks: [],
    distance: 0,
    setDistance: vi.fn(),
    thickness: 2,
    setThickness: vi.fn(),
    side: "out",
    setSide: vi.fn(),
    editing: false,
    done: vi.fn(),
    edit: vi.fn(),
    clear: vi.fn(),
    preview: null,
    help: "",
    ...c,
  }) as SurfaceSession;

describe("Offset surface panel (#873)", () => {
  it("asks for faces, and can't finish without them", () => {
    render(<SurfacePanel x={session({})} onCancel={() => {}} />);
    expect(screen.getByText(/Click the faces to copy\./)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "OK" })).toHaveAttribute("aria-disabled", "true");
  });

  it("counts the faces, takes a distance and makes the surface", () => {
    const x = session({ part: "box", partName: "Box 1", refs: [5, 1] });
    render(<SurfacePanel x={x} onCancel={() => {}} />);
    expect(screen.getByText(/2 faces on Box 1\./)).toBeInTheDocument();
    const d = screen.getByRole("textbox", { name: /Distance/ });
    // Enter in the field makes the surface with what the field holds.
    fireEvent.change(d, { target: { value: "-1.5" } });
    fireEvent.keyDown(d, { key: "Enter" });
    expect(x.done).toHaveBeenCalledWith(-1.5);
    fireEvent.click(screen.getByRole("button", { name: "Take every face out" }));
    expect(x.clear).toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "OK" }));
    expect(x.done).toHaveBeenCalledTimes(2);
  });
});

describe("Thicken panel (#874)", () => {
  it("asks for a surface and says why you would thicken one", () => {
    render(<SurfacePanel x={session({ tool: "thicken" })} onCancel={() => {}} />);
    expect(screen.getByText("Click a surface")).toBeInTheDocument();
    expect(screen.getByText(/A surface has no inside\./)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "OK" })).toHaveAttribute("aria-disabled", "true");
  });

  it("names the surface, picks the side and shows why it can't be made", () => {
    const x = session({ tool: "thicken", part: "s", partName: "Surface 1" });
    const cancel = vi.fn();
    render(
      <SurfacePanel
        x={x}
        preview={{ bodies: null, busy: false, error: "This surface can't be made 9 mm thick. Try a thinner wall, or the other side." }}
        onCancel={cancel}
      />,
    );
    expect(screen.getByText("Surface 1")).toBeInTheDocument();
    expect(screen.getByRole("group", { name: "Side" }).querySelector("[aria-pressed=true]")).toHaveTextContent("Out");
    fireEvent.click(screen.getByRole("button", { name: "Both" }));
    expect(x.setSide).toHaveBeenCalledWith("both");
    expect(screen.getByRole("alert")).toHaveTextContent("Try a thinner wall");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(cancel).toHaveBeenCalled();
  });
});
