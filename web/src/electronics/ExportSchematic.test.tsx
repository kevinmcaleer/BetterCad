import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { sampleBoard } from "@bettercad/electronics/sample";
import ExportSchematic from "./ExportSchematic";

describe("the board's datasheet in Export (#1004)", () => {
  it("offers a datasheet of its own, and to add one to the schematic PDF", async () => {
    const d = sampleBoard();
    render(<ExportSchematic design={d} sheet={d.sheets[0]!} name="Pico rover" onClose={vi.fn()} />);
    expect(screen.getByRole("checkbox", { name: "Add the board's datasheet" })).not.toBeChecked();
    await userEvent.click(screen.getByRole("button", { name: "Datasheet" }));
    expect(screen.queryByLabelText("Paper")).toBeNull();
    expect(screen.getByLabelText("Title")).toHaveValue("Pico rover");
    expect(screen.queryByRole("checkbox", { name: "Add the board's datasheet" })).toBeNull();
    expect(screen.getByRole("button", { name: "Export" })).not.toHaveAttribute("aria-disabled");
  });

  it("asks for a board first", async () => {
    const d = { ...sampleBoard(), board: undefined };
    render(<ExportSchematic design={d} sheet={d.sheets[0]!} name="Pico rover" onClose={vi.fn()} />);
    expect(screen.queryByRole("checkbox", { name: "Add the board's datasheet" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Datasheet" }));
    expect(screen.getByRole("status")).toHaveTextContent("Push to PCB first to make a datasheet.");
    expect(screen.getByRole("button", { name: "Export" })).toHaveAttribute("aria-disabled", "true");
  });
});
