import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { SurfacePanel } from "./SurfaceTool";
import type { SurfaceSession } from "./useSurface";
import type { PreviewBody } from "../viewport/engine";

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
    tangent: false,
    setTangent: vi.fn(),
    gap: "heal",
    stretch: false,
    setStretch: vi.fn(),
    setGap: vi.fn(),
    tolerance: 0.01,
    setTolerance: vi.fn(),
    holeSize: 0,
    setHoleSize: vi.fn(),
    smoothHoles: false,
    setSmoothHoles: vi.fn(),
    canSmooth: false,
    growAngle: 30,
    setGrowAngle: vi.fn(),
    grow: vi.fn(),
    isMesh: false,
    others: [],
    otherName: null,
    drop: [],
    restore: vi.fn(),
    reach: 5,
    setReach: vi.fn(),
    how: "natural",
    setHow: vi.fn(),
    rule: "normal",
    setRule: vi.fn(),
    angle: 0,
    setAngle: vi.fn(),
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

describe("Patch, Stitch and Unstitch panels (#871, #880)", () => {
  it("Patch picks edges and how the patch meets them", () => {
    const x = session({ tool: "patch", part: "box", partName: "Box 1", refs: [3] });
    render(<SurfacePanel x={x} onCancel={() => {}} />);
    expect(screen.getByText(/One click on an open edge finds the whole loop/)).toBeInTheDocument();
    expect(screen.getByRole("group", { name: "How the patch meets its edges" }).querySelector("[aria-pressed=true]")).toHaveTextContent("Touching");
    fireEvent.click(screen.getByRole("button", { name: "Tangent" }));
    expect(x.setTangent).toHaveBeenCalledWith(true);
    fireEvent.click(screen.getByRole("button", { name: "OK" }));
    expect(x.done).toHaveBeenCalled();
  });

  it("Stitch needs two surfaces, and takes a tolerance", () => {
    const one = session({ tool: "stitch", part: "a", partName: "Surface 1" });
    const { unmount } = render(<SurfacePanel x={one} onCancel={() => {}} />);
    expect(screen.getByRole("button", { name: "OK" })).toHaveAttribute("aria-disabled", "true");
    unmount();
    const two = session({ tool: "stitch", part: "a", partName: "Surface 1", others: ["b"] });
    render(<SurfacePanel x={two} onCancel={() => {}} />);
    expect(screen.getByText("2 selected")).toBeInTheDocument();
    const t = screen.getByRole("textbox", { name: /Tolerance/ });
    fireEvent.change(t, { target: { value: "0.1" } });
    fireEvent.keyDown(t, { key: "Enter" });
    expect(two.done).toHaveBeenCalledWith(0.1);
  });

  it("Unstitch says what happens to the body", () => {
    render(<SurfacePanel x={session({ tool: "unstitch", part: "box", partName: "Box 1", refs: [5] })} onCancel={() => {}} />);
    expect(screen.getByText(/the body is left open where they were/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "OK" })).not.toHaveAttribute("aria-disabled", "true");
  });
});

describe("Trim and Extend panels (#877, #879)", () => {
  it("Trim walks from the surface, to the body that cuts it, to the pieces to remove", () => {
    const { rerender } = render(<SurfacePanel x={session({ tool: "trim" })} onCancel={() => {}} />);
    expect(screen.getByText("Click a surface")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "OK" })).toHaveAttribute("aria-disabled", "true");
    rerender(<SurfacePanel x={session({ tool: "trim", part: "s", partName: "Surface 1" })} onCancel={() => {}} />);
    expect(screen.getByText("Click a body")).toBeInTheDocument();
    const x = session({ tool: "trim", part: "s", partName: "Surface 1", others: ["b"], otherName: "Box 2", drop: [[1, 2, 3]] });
    rerender(<SurfacePanel x={x} onCancel={() => {}} />);
    expect(screen.getByText("Box 2")).toBeInTheDocument();
    expect(screen.getByText(/The cutting body stays as it is\./)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Put every piece back" }));
    expect(x.restore).toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "OK" }));
    expect(x.done).toHaveBeenCalled();
  });

  it("Extend takes a distance and how the surface leaves its edge", () => {
    const x = session({ tool: "extend", part: "s", partName: "Surface 1", refs: [2] });
    render(<SurfacePanel x={x} onCancel={() => {}} />);
    expect(screen.getByRole("group", { name: "Type" }).querySelector("[aria-pressed=true]")).toHaveTextContent("Natural");
    fireEvent.click(screen.getByRole("button", { name: "Square" }));
    expect(x.setHow).toHaveBeenCalledWith("perpendicular");
    const d = screen.getByRole("textbox", { name: /Distance/ });
    fireEvent.change(d, { target: { value: "7.5" } });
    fireEvent.keyDown(d, { key: "Enter" });
    expect(x.done).toHaveBeenCalledWith(7.5);
  });
});

describe("Untrim and Merge faces panels (#878, #881)", () => {
  it("Untrim asks for an edge of a hole", () => {
    const { rerender } = render(<SurfacePanel x={session({ tool: "untrim" })} onCancel={() => {}} />);
    expect(screen.getByText(/One edge of a hole is enough\./)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "OK" })).toHaveAttribute("aria-disabled", "true");
    const x = session({ tool: "untrim", part: "s", partName: "Surface 1", refs: [4] });
    rerender(<SurfacePanel x={x} onCancel={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "OK" }));
    expect(x.done).toHaveBeenCalled();
  });

  it("Merge faces names the body and shows why there is nothing to merge", () => {
    const x = session({ tool: "mergeFaces", part: "b", partName: "Box 1" });
    const why = "No two faces of this body lie on the same surface, so there is nothing to merge.";
    render(<SurfacePanel x={x} preview={{ bodies: null, busy: false, error: why }} onCancel={() => {}} />);
    expect(screen.getByText("Box 1")).toBeInTheDocument();
    expect(screen.getByText(why)).toBeInTheDocument();
  });
  it("Merge faces counts the faces before and after (#881)", () => {
    const x = session({ tool: "mergeFaces", part: "b", partName: "Box 1", faces: 24 });
    const mesh = { faceTris: new Uint32Array(11) } as unknown as NonNullable<PreviewBody["mesh"]>;
    const { rerender } = render(<SurfacePanel x={x} preview={{ bodies: null, busy: true, error: null }} onCancel={() => {}} />);
    expect(screen.getByRole("status")).toHaveTextContent("24 faces now");
    rerender(<SurfacePanel x={x} preview={{ bodies: [{ id: "b", mesh }], busy: false, error: null }} onCancel={() => {}} />);
    expect(screen.getByRole("status")).toHaveTextContent("24 faces now, 10 faces after");
  });
});

describe("Close holes panel (#864)", () => {
  it("names the body, says how holes are filled and closes them on OK", () => {
    const x = session({ tool: "closeHoles", part: "s", partName: "Surface 1" });
    render(<SurfacePanel x={x} onCancel={() => {}} />);
    expect(screen.getByText("Surface 1")).toBeInTheDocument();
    expect(screen.getByText(/When none is left, the body becomes a solid\./)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "OK" }));
    expect(x.done).toHaveBeenCalled();
  });

  it("takes the biggest hole to close and counts the holes that size takes in", () => {
    const x = session({ tool: "closeHoles", part: "s", partName: "Scan", holeSize: 0 });
    const { rerender } = render(<SurfacePanel x={x} holes={[2, 5, 40]} onCancel={() => {}} />);
    expect(screen.getByRole("status")).toHaveTextContent("All 3 closed");
    const size = screen.getByRole("textbox", { name: /Up to/ });
    fireEvent.change(size, { target: { value: "5" } });
    fireEvent.keyDown(size, { key: "Enter" });
    expect(x.setHoleSize).toHaveBeenCalledWith(5);
    rerender(<SurfacePanel x={{ ...x, holeSize: 5 }} holes={[2, 5, 40]} onCancel={() => {}} />);
    expect(screen.getByRole("status")).toHaveTextContent("2 of 3 closed");
  });
});

describe("Close holes panel, smooth fill (#864)", () => {
  it("offers Flat or Smooth only for a mesh held as triangles", () => {
    const x = session({ tool: "closeHoles", part: "s", partName: "Scan", canSmooth: true });
    const { rerender } = render(<SurfacePanel x={x} onCancel={() => {}} />);
    expect(screen.getByRole("group", { name: "Fill" }).querySelector("[aria-pressed=true]")).toHaveTextContent("Flat");
    fireEvent.click(screen.getByRole("button", { name: "Smooth" }));
    expect(x.setSmoothHoles).toHaveBeenCalledWith(true);
    rerender(<SurfacePanel x={{ ...x, canSmooth: false }} onCancel={() => {}} />);
    expect(screen.queryByRole("group", { name: "Fill" })).toBeNull();
  });
});

describe("Delete face panel on a mesh, Grow (#857)", () => {
  it("offers Grow with an angle on a mesh, once a face is picked", () => {
    const x = session({ tool: "deleteFace", part: "m", partName: "Scan", refs: [4], isMesh: true });
    const { rerender } = render(<SurfacePanel x={x} onCancel={() => {}} />);
    const angle = screen.getByRole("textbox", { name: /Up to/ });
    fireEvent.change(angle, { target: { value: "45" } });
    fireEvent.keyDown(angle, { key: "Enter" });
    expect(x.setGrowAngle).toHaveBeenCalledWith(45);
    fireEvent.click(screen.getByRole("button", { name: "Grow" }));
    expect(x.grow).toHaveBeenCalled();
    rerender(<SurfacePanel x={{ ...x, refs: [] }} onCancel={() => {}} />);
    expect(screen.getByRole("button", { name: "Grow" })).toHaveAttribute("aria-disabled", "true");
    rerender(<SurfacePanel x={{ ...x, isMesh: false }} onCancel={() => {}} />);
    expect(screen.queryByRole("button", { name: "Grow" })).toBeNull();
  });
});

describe("Delete face panel on a mesh, Smooth gap (#891)", () => {
  it("offers Smooth beside Fill only for a mesh held as triangles", () => {
    const x = session({ tool: "deleteFace", part: "m", partName: "Scan", refs: [4], isMesh: true, canSmooth: true, gap: "fill" });
    const { rerender } = render(<SurfacePanel x={x} onCancel={() => {}} />);
    fireEvent.click(within(screen.getByRole("group", { name: "Gap" })).getByRole("button", { name: "Smooth" }));
    expect(x.setGap).toHaveBeenCalledWith("smooth");
    rerender(<SurfacePanel x={{ ...x, gap: "smooth" }} onCancel={() => {}} />);
    expect(screen.getByText(/follows the curve round it/)).toBeInTheDocument();
    rerender(<SurfacePanel x={{ ...x, canSmooth: false }} onCancel={() => {}} />);
    expect(within(screen.getByRole("group", { name: "Gap" })).queryByRole("button", { name: "Smooth" })).toBeNull();
  });
});

describe("Ruled surface panel (#872)", () => {
  it("takes a distance, a type and an angle", () => {
    const x = session({ tool: "ruled", part: "b", partName: "Box 1", refs: [3] });
    render(<SurfacePanel x={x} onCancel={() => {}} />);
    expect(screen.getByRole("group", { name: "Type" }).querySelector("[aria-pressed=true]")).toHaveTextContent("Square");
    fireEvent.click(screen.getByRole("button", { name: "Along" }));
    expect(x.setRule).toHaveBeenCalledWith("tangent");
    expect(screen.getByRole("textbox", { name: /Angle/ })).toBeInTheDocument();
    const d = screen.getByRole("textbox", { name: /Distance/ });
    fireEvent.change(d, { target: { value: "-3" } });
    fireEvent.keyDown(d, { key: "Enter" });
    expect(x.done).toHaveBeenCalledWith(-3);
  });
});

describe("Boundary fill panel (#875)", () => {
  it("counts the walls and needs two before it can fill", () => {
    const one = session({ tool: "boundaryFill", part: "b", partName: "Box 1", others: [] });
    const { unmount } = render(<SurfacePanel x={one} onCancel={() => {}} />);
    expect(screen.getByRole("button", { name: "OK" })).toHaveAttribute("aria-disabled", "true");
    unmount();
    const x = session({ tool: "boundaryFill", part: "b", partName: "Box 1", others: ["s"] });
    render(
      <SurfacePanel
        x={x}
        preview={{ bodies: null, busy: false, error: "These don't close off a space. Extend or move them until they meet all the way round." }}
        onCancel={() => {}}
      />,
    );
    expect(screen.getByText(/each space the walls close off/)).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("These don't close off a space");
    fireEvent.click(screen.getByRole("button", { name: "OK" }));
    expect(x.done).toHaveBeenCalled();
  });
});

describe("Delete face panel (#884)", () => {
  it("needs a face, heals unless told not to, and shows why a gap can't close", () => {
    const none = session({ tool: "deleteFace" });
    const { unmount } = render(<SurfacePanel x={none} onCancel={() => {}} />);
    expect(screen.getByRole("button", { name: "OK" })).toHaveAttribute("aria-disabled", "true");
    unmount();
    const x = session({ tool: "deleteFace", part: "b", partName: "Box 1", refs: [2] });
    const why = "The faces round these can't close the gap. Delete more of the feature's faces, or choose Fill or Open.";
    render(<SurfacePanel x={x} preview={{ bodies: null, busy: false, error: why }} onCancel={() => {}} />);
    expect(screen.getByText(why)).toBeInTheDocument();
    const gap = screen.getByRole("group", { name: "Gap" });
    expect(within(gap).getByRole("button", { name: "Heal" })).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(within(gap).getByRole("button", { name: "Open" }));
    expect(x.setGap).toHaveBeenCalledWith("open");
    fireEvent.click(within(gap).getByRole("button", { name: "Fill" }));
    expect(x.setGap).toHaveBeenCalledWith("fill");
    fireEvent.click(screen.getByRole("button", { name: "OK" }));
    expect(x.done).toHaveBeenCalled();
  });
  it("says what Fill does, the way that works on a mesh (#891)", () => {
    render(<SurfacePanel x={session({ tool: "deleteFace", part: "c", partName: "bracket", refs: [4], gap: "fill" })} onCancel={() => {}} />);
    expect(within(screen.getByRole("group", { name: "Gap" })).getByRole("button", { name: "Fill" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText(/covers the gap with a flat patch/)).toBeInTheDocument();
  });
});

describe("Replace face panel (#884)", () => {
  it("wants faces and a surface, and offers to extend the surface", () => {
    const half = session({ tool: "replaceFace", part: "b", partName: "Box 1", refs: [5] });
    const { unmount } = render(<SurfacePanel x={half} onCancel={() => {}} />);
    expect(screen.getByText("Click a surface")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "OK" })).toHaveAttribute("aria-disabled", "true");
    unmount();
    const x = session({ tool: "replaceFace", part: "b", partName: "Box 1", refs: [5], others: ["s"], otherName: "Surface 1" });
    const why = "The surface doesn't reach across the faces round these. Tick Extend the surface, or pick a bigger one.";
    render(<SurfacePanel x={x} preview={{ bodies: null, busy: false, error: why }} onCancel={() => {}} />);
    expect(screen.getByText("Surface 1")).toBeInTheDocument();
    expect(screen.getByText(why)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("checkbox", { name: "Extend the surface" }));
    expect(x.setStretch).toHaveBeenCalledWith(true);
    fireEvent.click(screen.getByRole("button", { name: "OK" }));
    expect(x.done).toHaveBeenCalled();
  });
});
