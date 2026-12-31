import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { emptyBoard, emptyDesign, type ElectronicsDesign } from "@bettercad/electronics";
import { JigsawStages } from "./JigsawStages";
import { eui } from "./ui";

const withBoard = (): ElectronicsDesign => ({ ...emptyDesign(), board: emptyBoard() });

beforeEach(() => eui.set({ view: "schematic", pieces: true, card: null }));

describe("Jigsaw's stages on the top row (#1085)", () => {
  it("shows the four stages, with the open one chosen", () => {
    render(<JigsawStages design={emptyDesign()} />);
    const tabs = screen.getAllByRole("tab");
    expect(tabs.map((t) => t.textContent)).toEqual(["Pieces", "Schematic", "PCB", "3D"]);
    expect(screen.getByRole("tab", { name: "Pieces" })).toHaveAttribute("aria-selected", "true");
    fireEvent.click(screen.getByRole("tab", { name: "Schematic" }));
    expect(eui.get().pieces).toBe(false);
    expect(screen.getByRole("tab", { name: "Schematic" })).toHaveAttribute("aria-selected", "true");
    fireEvent.click(screen.getByRole("tab", { name: "3D" }));
    expect(eui.get().view).toBeNull();
    fireEvent.click(screen.getByRole("tab", { name: "Pieces" }));
    expect(eui.get()).toMatchObject({ view: "schematic", pieces: true });
  });

  it("keeps Order the board back until there is a board, and says why", () => {
    render(<JigsawStages design={emptyDesign()} />);
    const order = screen.getByRole("button", { name: "Order the board" });
    expect(order).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(order);
    expect(eui.get().card).toBeNull();
  });

  it("opens the order card on the board", () => {
    render(<JigsawStages design={withBoard()} />);
    fireEvent.click(screen.getByRole("button", { name: "Order the board" }));
    expect(eui.get()).toMatchObject({ view: "pcb", card: "order" });
  });

  it("puts the board in the model on the way to 3D, once", () => {
    const onAddBoard = vi.fn();
    const { rerender } = render(<JigsawStages design={withBoard()} inModel={false} onAddBoard={onAddBoard} />);
    fireEvent.click(screen.getByRole("tab", { name: "3D" }));
    expect(onAddBoard).toHaveBeenCalledTimes(1);
    rerender(<JigsawStages design={withBoard()} inModel onAddBoard={onAddBoard} />);
    fireEvent.click(screen.getByRole("tab", { name: "PCB" }));
    fireEvent.click(screen.getByRole("tab", { name: "3D" }));
    expect(onAddBoard).toHaveBeenCalledTimes(1);
  });

  it("floats over the 3D view on a phone, without the order button", () => {
    render(<JigsawStages design={emptyDesign()} floating />);
    expect(screen.getAllByRole("tab")).toHaveLength(4);
    expect(screen.queryByRole("button", { name: "Order the board" })).toBeNull();
  });
});
