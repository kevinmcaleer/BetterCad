import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { emptyDesign, type ElectronicsDesign } from "@bettercad/electronics";
import { robotBlocksBoard } from "@bettercad/electronics/sample-blocks";
import type { EEdit } from "./actions";
import TestBoard from "./TestBoard";

function setup(start: ElectronicsDesign) {
  let design = start;
  const labels: string[] = [];
  const view = () => <TestBoard design={design} name="Robot board" edit={edit} onClose={() => {}} />;
  const edit: EEdit = (change, label) => {
    design = change(design);
    labels.push(label);
    ui.rerender(view());
  };
  const ui = render(view());
  return { labels, design: () => design };
}

describe("the Test the board card", () => {
  it("lists the voltages to check, then the tests, and saves the script", async () => {
    setup(robotBlocksBoard());
    const volts = screen.getByRole("table", { name: "Voltages to check" });
    expect(within(volts).getAllByRole("row")).toHaveLength(5);
    expect(within(volts).getByText("3.14 to 3.47 V")).toBeTruthy();
    const tests = within(screen.getByRole("list", { name: "Tests the script runs" })).getAllByRole("listitem");
    expect(tests.map((li) => li.querySelector("strong")!.textContent)).toEqual([
      "A1 is running",
      "I2C on GP0 and GP1",
      "Servo M1",
      "Servo M2",
      "Motor M5",
      "Motor M6",
    ]);
    const made = vi.fn((_: Blob) => "blob:x");
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: made, revokeObjectURL: () => {} }));
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    await userEvent.click(screen.getByRole("button", { name: "Save the script" }));
    expect(click).toHaveBeenCalledOnce();
    expect(click.mock.contexts[0]).toMatchObject({ download: "robot_board_test.py" });
    expect(made.mock.calls[0]![0].type).toBe("text/x-python");
    click.mockRestore();
    vi.unstubAllGlobals();
  });

  it("adds test points as one step, and the table then names them", async () => {
    const s = setup(robotBlocksBoard());
    await userEvent.click(screen.getByRole("button", { name: "Add test points" }));
    expect(s.labels).toEqual(["Add test points"]);
    expect(screen.getByRole("status").textContent).toMatch(/^Added TP1, TP2, TP3, TP4, TP5\./);
    expect(within(screen.getByRole("table", { name: "Voltages to check" })).getByText("TP4")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Add test points" })).toBeNull();
  });

  it("says what it needs when there is no controller to test", () => {
    setup(emptyDesign());
    expect(screen.getByText(/^Add a Raspberry Pi Pico/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Save the script" })).toBeNull();
  });
});
