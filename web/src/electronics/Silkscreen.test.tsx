import { readFileSync } from "node:fs";
import { join } from "node:path";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import type { ElectronicsDesign } from "@bettercad/electronics";
import { addText } from "@bettercad/electronics/pcb/route";
import type { EEdit } from "./actions";
import Silkscreen from "./Silkscreen";

/** The robot board from blocks, laid out: servo headers, a battery socket and motor terminals to label. */
const sample = (): ElectronicsDesign =>
  JSON.parse(readFileSync(join(__dirname, "../../../fixtures/electronics/robot-blocks.design.json"), "utf8")) as ElectronicsDesign;

function setup(start: ElectronicsDesign, readOnly = false) {
  let design = start;
  const labels: string[] = [];
  const view = () => <Silkscreen design={design} name="Robot" edit={edit} readOnly={readOnly} onClose={() => {}} />;
  const edit: EEdit = (change, label) => {
    design = change(design);
    labels.push(label);
    ui.rerender(view());
  };
  const ui = render(view());
  return { labels, design: () => design };
}
const silk = (d: ElectronicsDesign) => d.board!.texts.filter((t) => t.id.startsWith("sk-"));

describe("the Silkscreen card (#1084)", () => {
  it("labels the pins, names the pieces and the board, each as one step, and takes them off again", async () => {
    const user = userEvent.setup();
    const { labels, design } = setup(sample());
    const own = design().board!.texts.length;

    await user.click(screen.getByRole("button", { name: "Label the pins" }));
    expect(screen.getByRole("status")).toHaveTextContent(/^Wrote \d+ pin labels\./);
    expect(silk(design()).some((t) => t.text === "GND")).toBe(true);
    expect(screen.getByRole("button", { name: "Label the pins again" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Name the pieces" }));
    expect(screen.getByRole("status")).toHaveTextContent(/^Wrote \d+ piece names\./);

    expect(screen.getByRole("textbox", { name: "Board name" })).toHaveValue("Robot");
    await user.clear(screen.getByRole("textbox", { name: "Version" }));
    await user.type(screen.getByRole("textbox", { name: "Version" }), "v2");
    await user.click(screen.getByRole("button", { name: "Add the name" }));
    expect(silk(design()).find((t) => t.id === "sk-title")!.text).toBe("Robot v2");
    expect(labels).toEqual(["Label the pins", "Name the pieces", "Add the board's name"]);

    // What was written prints at both houses.
    expect(screen.getAllByText(/Every text is big enough\./)).toHaveLength(2);

    await user.click(screen.getByRole("button", { name: "Take them off" }));
    expect(design().board!.texts.length).toBe(own);
  });

  it("letters the name in a box, and sets the board and ink colours with a warning when the ink would not show", async () => {
    const user = userEvent.setup();
    const { labels, design } = setup(sample());
    await user.selectOptions(screen.getByRole("combobox", { name: "Lettering" }), "In a box");
    await user.click(screen.getByRole("button", { name: "Add the name" }));
    expect(design().board!.shapes.some((s) => s.id === "sk-title-box")).toBe(true);
    await user.selectOptions(screen.getByRole("combobox", { name: "Lettering" }), "Bold");
    await user.click(screen.getByRole("button", { name: "Update the name" }));
    expect(design().board!.shapes.some((s) => s.id === "sk-title-box")).toBe(false);
    expect(silk(design()).find((t) => t.id === "sk-title")!.bold).toBe(true);

    expect(screen.getByRole("combobox", { name: "Board colour" })).toHaveValue("green");
    await user.selectOptions(screen.getByRole("combobox", { name: "Board colour" }), "White");
    expect(design().board!.mask).toBe("white");
    expect(screen.getByText("White ink will not show on a white board. Use black ink.")).toBeInTheDocument();
    await user.selectOptions(screen.getByRole("combobox", { name: "Ink colour" }), "Black");
    expect(design().board!.silk).toBe("black");
    expect(screen.queryByText(/will not show/)).not.toBeInTheDocument();
    expect(labels.slice(-2)).toEqual(["Change the board's colour", "Change the silkscreen's colour"]);
  });

  it("says which text a house will not print well, and how to fix it", () => {
    const d = sample();
    setup(addText({ ...d, board: { ...d.board!, texts: [] } }, 20, 20, "Robot", "silk-top", 1.2));
    // 1.2 mm text has 0.86 mm capitals: PCBWay prints them, JLCPCB's standard silkscreen starts at 1 mm.
    const houses = screen.getAllByRole("listitem");
    expect(houses[0]).toHaveTextContent("PCBWay prints capitals from 0.8 mm tall with lines from 0.15 mm. Every text is big enough.");
    expect(houses[1]).toHaveTextContent('1 text will not print well. "Robot": its capitals are 0.86 mm tall, and JLCPCB prints from 1 mm.');
    expect(screen.getByText(/set its size to 1\.39 mm or more/)).toBeInTheDocument();
  });

  it("asks for a board first", () => {
    const bare = sample();
    delete bare.board;
    setup(bare);
    expect(screen.getByText("Make the board first. Then come back to label it.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Label the pins" })).not.toBeInTheDocument();
  });

  it("adds a QR code for a link as one step, updates it, and takes it off", async () => {
    const user = userEvent.setup();
    const { labels, design } = setup(sample());
    const add = screen.getByRole("button", { name: "Add a QR code" });
    expect(add).toHaveAttribute("aria-disabled", "true");
    await user.type(screen.getByRole("textbox", { name: "Link for a QR code" }), "https://www.kevsrobots.com");
    await user.click(add);
    expect(await screen.findByRole("button", { name: "Update the QR code" })).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent(/^Added a QR code [\d.]+ mm wide underneath, where there was room\./);
    expect(design().board!.pictures!.filter((p) => p.id === "sk-qr")).toHaveLength(1);
    expect(labels.at(-1)).toBe("Add a QR code");
    await user.click(screen.getByRole("button", { name: "Take the QR code off" }));
    expect(design().board!.pictures!.some((p) => p.id === "sk-qr")).toBe(false);
    expect(screen.getByRole("button", { name: "Add a QR code" })).toBeInTheDocument();
  });
});
