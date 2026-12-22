import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { newDoc, type Part } from "../state/document";
import type { FileStore } from "../files/fileStore";
import { ExportDialog } from "./ExportDialog";

const parts = [
  { id: "a", name: "Wheel" },
  { id: "b", name: "Axle" },
] as Part[];

const setup = (bodies?: string[], name?: string) => {
  const estimate = { solids: 1, triangles: 1200, bytes: 60_000, skipped: 0 };
  const call = vi.fn((method: string) => {
    const v = method === "estimate" ? estimate : { files: [{ name: "Wheel.stl", bytes: new Uint8Array([1]) }] };
    return Object.assign(Promise.resolve(v), { cancel: vi.fn() });
  });
  const files = { saveFiles: vi.fn(async (f: { name: string }[]) => ({ names: f.map((x) => x.name) })) } as unknown as FileStore;
  render(
    <ExportDialog
      open
      onClose={vi.fn()}
      doc={{ ...newDoc(), name: "Rover" }}
      upTo={0}
      parts={parts}
      selection={[]}
      call={call as never}
      files={files}
      say={vi.fn()}
      onGroup={vi.fn()}
      bodies={bodies}
      name={name}
    />,
  );
  return { call };
};

describe("ExportDialog for one body", () => {
  it("exports only that body, named after it", async () => {
    const { call } = setup(["a"]);
    expect(screen.getByRole("dialog", { name: "Export Wheel" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "URDF" })).toBeNull();
    expect(screen.queryByRole("button", { name: "All bodies" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "3MF" }));
    await waitFor(() => expect(screen.getByRole("status").textContent).toMatch(/triangles/));
    fireEvent.click(screen.getByRole("button", { name: "Export" }));
    await waitFor(() => expect(call).toHaveBeenCalledWith("export", expect.objectContaining({ bodies: ["a"], format: "3mf", name: "Wheel" })));
  });

  it("offers one file or one each for several bodies", async () => {
    const { call } = setup(["a", "b"]);
    expect(screen.getByRole("dialog", { name: "Export 2 bodies" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Each on its own" }));
    await waitFor(() => expect(call).toHaveBeenLastCalledWith("estimate", expect.objectContaining({ bodies: ["a", "b"], separate: true })));
  });

  it("exports a component as one whole file named after it, for print in place", async () => {
    const { call } = setup(["a", "b"], "Hinge");
    expect(screen.getByRole("dialog", { name: "Export Hinge" })).toBeTruthy();
    await waitFor(() => expect(call).toHaveBeenLastCalledWith("estimate", expect.objectContaining({ bodies: ["a", "b"], separate: false, whole: true })));
    fireEvent.click(screen.getByRole("button", { name: "Export" }));
    await waitFor(() => expect(call).toHaveBeenCalledWith("export", expect.objectContaining({ whole: true, name: "Hinge" })));
    fireEvent.click(screen.getByRole("button", { name: "Each on its own" }));
    await waitFor(() => expect(call).toHaveBeenLastCalledWith("estimate", expect.objectContaining({ separate: true, whole: false })));
  });

  it("keeps the whole-model choices for the model's own export", () => {
    setup();
    expect(screen.getByRole("dialog", { name: "Export" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "URDF" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "All bodies" })).toBeTruthy();
  });
});

describe("ExportDialog and bodies with gaps (#869)", () => {
  const open = (gaps: string[], bodies?: string[]) => {
    const onCheck = vi.fn();
    const call = vi.fn((method: string) => {
      const v =
        method === "estimate" ? { solids: 1, triangles: 1200, bytes: 60_000, skipped: 0 } : { files: [{ name: "Wheel.stl", bytes: new Uint8Array([1]) }] };
      return Object.assign(Promise.resolve(v), { cancel: vi.fn() });
    });
    const files = { saveFiles: vi.fn(async (f: { name: string }[]) => ({ names: f.map((x) => x.name) })) } as unknown as FileStore;
    render(
      <ExportDialog
        open
        onClose={vi.fn()}
        doc={{ ...newDoc(), name: "Rover" }}
        upTo={0}
        parts={parts}
        selection={[]}
        call={call as never}
        files={files}
        say={vi.fn()}
        onGroup={vi.fn()}
        bodies={bodies}
        gaps={gaps}
        onCheck={onCheck}
      />,
    );
    return { call, onCheck };
  };
  it("warns that a body with gaps may print wrong, offers the check, and still exports", async () => {
    const { call, onCheck } = open(["a"], ["a"]);
    fireEvent.click(screen.getByRole("button", { name: "STL" }));
    expect(screen.getByText("Wheel has gaps, so a slicer may print it wrong. You can still export.")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByText(/triangles/)).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: "Export" }));
    await waitFor(() => expect(call).toHaveBeenCalledWith("export", expect.objectContaining({ bodies: ["a"] })));
    fireEvent.click(screen.getByRole("button", { name: "Check geometry" }));
    expect(onCheck).toHaveBeenCalledWith("a");
  });
  it("counts several, says nothing for sound bodies, and nothing for STEP", () => {
    open(["a", "b"]);
    fireEvent.click(screen.getByRole("button", { name: "STL" }));
    expect(screen.getByText("2 bodies have gaps, so a slicer may print them wrong. You can still export.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "STEP" }));
    expect(screen.queryByText(/gaps/)).not.toBeInTheDocument();
  });
  it("says nothing when the body exported is sound", () => {
    open(["b"], ["a"]);
    fireEvent.click(screen.getByRole("button", { name: "STL" }));
    expect(screen.queryByText(/gaps/)).not.toBeInTheDocument();
  });
});
