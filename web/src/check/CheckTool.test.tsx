import { createRef } from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { GeometryReport } from "@bettercad/kernel";
import { addPart, newDoc, type Part } from "../state/document";
import type { View3DHandle } from "../viewport/View3D";
import { CheckTool } from "./CheckTool";
import { answers } from "./problems";

const box = { id: "b", name: "Box 1" } as Part;
const sound: GeometryReport = { triangles: 12, shells: 1, hollows: 0, closed: true, oriented: true, outward: true, volume: 8000, problems: [] };
const broken: GeometryReport = {
  tidied: { flipped: 3, insideOut: 1, flat: 0, repeated: 2 },
  triangles: 1200,
  shells: 1,
  hollows: 0,
  closed: false,
  oriented: false,
  outward: false,
  volume: 0,
  problems: [
    {
      kind: "hole",
      count: 2,
      groups: [
        { box: { min: [0, 0, 10], max: [10, 10, 10] }, count: 4, length: 40, segs: [] },
        { box: { min: [0, 0, 0], max: [10, 10, 0] }, count: 4, length: 40, segs: [] },
      ],
    },
    { kind: "flipped", count: 3, groups: [{ box: { min: [0, 0, 0], max: [10, 0, 10] }, count: 3, tris: [1, 2, 3], mesh: [] }] },
  ],
};

/** The tool with a kernel that answers `report`, and a view that records where it was asked to look. */
function open(report: GeometryReport | Error, first: string | null = "b", part: Part = box) {
  const fitBox = vi.fn();
  const view = createRef<View3DHandle>() as { current: View3DHandle | null };
  view.current = {
    engine: () => ({ fitBox, setInput: vi.fn(), showHover: vi.fn(), addOverlay: vi.fn(), removeOverlay: vi.fn(), lineMat: vi.fn(), invalidate: vi.fn() }),
  } as unknown as View3DHandle;
  const call = vi.fn(() => Object.assign(report instanceof Error ? Promise.reject(report) : Promise.resolve(report), { cancel: vi.fn() }));
  const onHelp = vi.fn();
  const onClose = vi.fn();
  const record = vi.fn();
  const onSkin = vi.fn();
  const { unmount } = render(
    <CheckTool
      doc={newDoc()}
      at={0}
      parts={[part]}
      first={first}
      call={call as never}
      view={view}
      record={record}
      onSkin={onSkin}
      onHelp={onHelp}
      onClose={onClose}
    />,
  );
  return { fitBox, call, onHelp, onClose, record, onSkin, unmount };
}

describe("Check geometry card (#861)", () => {
  it("shows which way faces point while Normals is on, and puts the bodies back when it is off or the card closes", () => {
    const x = open(sound);
    expect(x.onSkin).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Show" }));
    const skin = x.onSkin.mock.calls.at(-1)![0] as { uniforms: Record<string, unknown> };
    expect(Object.keys(skin.uniforms)).toEqual(["outside", "inside", "line"]);
    fireEvent.click(screen.getByRole("button", { name: "Hide" }));
    expect(x.onSkin).toHaveBeenLastCalledWith(null);
    fireEvent.click(screen.getByRole("button", { name: "Show" }));
    expect(x.onSkin.mock.calls.at(-1)![0]).not.toBeNull();
    x.unmount();
    expect(x.onSkin).toHaveBeenLastCalledWith(null);
  });
  it("asks for a body when none is picked", () => {
    const x = open(sound, null);
    expect(screen.getByText("Click a body")).toBeInTheDocument();
    expect(x.call).not.toHaveBeenCalled();
    expect(x.onHelp).toHaveBeenLastCalledWith("Click a body to check it.");
  });
  it("says a sound body is sound, and what it looked for", async () => {
    const x = open(sound);
    expect(screen.getByText(/Checking Box 1\./)).toBeInTheDocument();
    expect(await screen.findByText(/Nothing wrong found\. Checked 12 triangles for holes,/)).toBeInTheDocument();
    expect(x.call).toHaveBeenCalledWith("check", expect.objectContaining({ body: "b" }));
    expect(screen.getByText("Yes, 8,000 mm³")).toBeInTheDocument();
    expect(screen.queryByRole("list", { name: "Problems found" })).not.toBeInTheDocument();
  });
  it("says when an import with no gaps is still not a solid, and does not call it sound", async () => {
    open({ ...sound, unsewn: true });
    expect(
      await screen.findByText(
        "This import has no gaps, but it did not join into one solid, so it can't be combined or cut. Clean the file in a slicer and import it again.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Nothing wrong found/)).not.toBeInTheDocument();
  });
  it("offers Close holes where a hole is found, and records it as a step", async () => {
    const x = open(broken);
    fireEvent.click(await screen.findByRole("button", { name: "Close holes" }));
    expect(x.record).toHaveBeenCalledWith(expect.any(Function), "Close holes");
    const step = x.record.mock.calls[0]![0](addPart(newDoc(), "box", "b"), undefined).features.at(-1);
    expect(step).toMatchObject({ type: "closeHoles", part: "b" });
  });
  it("offers Weld seams for holes in a mesh, and records it as a step", async () => {
    const x = open(broken, "b", { ...box, imported: { mesh: true } } as unknown as Part);
    fireEvent.click(await screen.findByRole("button", { name: "Weld seams" }));
    expect(x.record).toHaveBeenCalledWith(expect.any(Function), "Weld");
    const step = x.record.mock.calls[0]![0](addPart(newDoc(), "box", "b"), undefined).features.at(-1);
    expect(step).toMatchObject({ type: "weld", part: "b", size: 0.01 });
  });
  it("does not offer Weld seams on a body that is no mesh", async () => {
    open(broken);
    await screen.findByRole("button", { name: "Close holes" });
    expect(screen.queryByRole("button", { name: "Weld seams" })).not.toBeInTheDocument();
  });
  it("offers Remove loose bits where the check finds some", async () => {
    const x = open({
      ...sound,
      shells: 2,
      problems: [{ kind: "loose", count: 1, groups: [{ box: { min: [20, 0, 0], max: [20.1, 0.1, 0.1] }, count: 4, tris: [], mesh: [] }] }],
    });
    fireEvent.click(await screen.findByRole("button", { name: "Remove loose bits" }));
    const step = x.record.mock.calls[0]![0](addPart(newDoc(), "box", "b"), undefined).features.at(-1);
    expect(step).toMatchObject({ type: "removeLoose", part: "b" });
    expect(screen.queryByRole("button", { name: "Close holes" })).not.toBeInTheDocument();
  });
  it("offers Join pieces on a mesh that is several closed pieces in one body (#866)", async () => {
    const skin = { ...box, imported: { mesh: true, skin: true } } as unknown as Part;
    const x = open({ ...sound, shells: 3 }, "b", skin);
    expect(await screen.findByText(/is 3 separate pieces in one body/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Join pieces" }));
    const step = x.record.mock.calls[0]![0](addPart(newDoc(), "box", "b"), undefined).features.at(-1);
    expect(step).toMatchObject({ type: "joinPieces", part: "b" });
  });
  it("does not count a hollow as a piece to join", async () => {
    const skin = { ...box, imported: { mesh: true, skin: true } } as unknown as Part;
    open({ ...sound, shells: 2, hollows: 1 }, "b", skin);
    await screen.findByText(/Nothing wrong found/);
    expect(screen.queryByRole("button", { name: "Join pieces" })).not.toBeInTheDocument();
  });
  it("does not offer it for one piece, or for a body that is no mesh held as triangles", async () => {
    open({ ...sound, shells: 3 });
    await screen.findByText(/Nothing wrong found/);
    expect(screen.queryByRole("button", { name: "Join pieces" })).not.toBeInTheDocument();
  });
  it("offers no repair for a sound body", async () => {
    open(sound);
    await screen.findByText(/Nothing wrong found/);
    expect(screen.queryByRole("button", { name: "Close holes" })).not.toBeInTheDocument();
  });
  it("lists each problem in plain words and steps the view through its places", async () => {
    const x = open(broken);
    const list = await screen.findByRole("list", { name: "Problems found" });
    expect(list).toBeInTheDocument();
    expect(screen.getByText("No, 2 holes")).toBeInTheDocument();
    expect(screen.getByText("No, 3 faces pointing inwards")).toBeInTheDocument();
    expect(screen.getByText("No, it is open")).toBeInTheDocument();
    expect(screen.getByText(/2 kinds of problem found\./)).toBeInTheDocument();
    expect(
      screen.getByText(
        "Importing already turned 3 faces that pointed inwards, turned the part the right way out and left out 2 repeated triangles. The file itself still has those faults.",
      ),
    ).toBeInTheDocument();
    const holes = screen.getByRole("button", { name: /^2 holes/ });
    expect(holes).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(holes);
    expect(screen.getByRole("button", { name: /^2 holes, place 1 of 2/ })).toHaveAttribute("aria-pressed", "true");
    expect(x.fitBox).toHaveBeenLastCalledWith([expect.any(Number), expect.any(Number), expect.closeTo(6.46, 1)], expect.anything());
    fireEvent.click(screen.getByRole("button", { name: /^2 holes/ }));
    expect(screen.getByRole("button", { name: /^2 holes, place 2 of 2/ })).toBeInTheDocument();
    expect(x.fitBox).toHaveBeenCalledTimes(2);
    fireEvent.click(screen.getByRole("button", { name: /^3 faces pointing inwards/ }));
    expect(screen.getByRole("button", { name: /^2 holes/ })).toHaveAttribute("aria-pressed", "false");
  });
  it("shows why a body could not be checked, and closes", async () => {
    const x = open(new Error("That body is gone."));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("That body is gone."));
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Close" })));
    expect(x.onClose).toHaveBeenCalled();
  });
});

describe("the three quick answers", () => {
  it("reads a closed skin that is inside out", () => {
    const r: GeometryReport = { ...sound, outward: false, volume: -8000, problems: [{ kind: "insideOut", count: 1, groups: [] }] };
    expect(answers(r).map((a) => a.text)).toEqual(["Yes", "Yes", "No, it is inside out"]);
  });
});
