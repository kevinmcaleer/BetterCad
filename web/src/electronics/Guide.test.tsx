import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BASICS, emptyDesign, placePart, pushToBoard, type ElectronicsDesign } from "@bettercad/electronics";
import { showView, startGuide, type EEdit } from "./actions";
import ElectronicsView, { ElectronicsRibbon } from "./Electronics";
import { eui } from "./ui";

// The starter library is fetched in the app; here it is read from the file the app would fetch.
vi.mock("./starter", async () => {
  const { readFileSync } = await import("node:fs");
  const { join } = await import("node:path");
  const pack = JSON.parse(readFileSync(join(__dirname, "../../../packages/electronics/library/starter.json"), "utf8")) as unknown;
  return { loadStarter: () => Promise.resolve(pack), basicsPack: () => pack };
});

/** The view over a design held here, as the editor's history store would hold it. */
function setup(start?: ElectronicsDesign) {
  let design = start;
  const labels: string[] = [];
  const view = () => <ElectronicsView design={design} edit={edit} />;
  const edit: EEdit = (change, label) => {
    design = change(design ?? emptyDesign());
    labels.push(label);
    ui.rerender(view());
  };
  const ui = render(view());
  return { labels, design: () => design };
}

const bar = () => screen.getByRole("navigation", { name: "Build a board" });
const step = (name: string) => within(bar()).getByRole("button", { name: new RegExp(name) });

afterEach(() => act(() => eui.reset()));

describe("Build a board, the guided path (#944)", () => {
  it("starts from the empty schematic's card and asks what you are making", async () => {
    act(() => showView("schematic"));
    setup();
    await userEvent.click(screen.getByRole("button", { name: "Build a board step by step" }));
    const card = await screen.findByRole("group", { name: "What are you making? options" });
    expect(screen.queryByText("Start with a part.")).toBeNull();
    expect(step("What you are making")).toHaveAttribute("aria-current", "step");
    // Nothing to work on yet, so the later steps wait.
    expect(step("Your circuit")).toBeDisabled();
    expect(step("Lay it out")).toBeDisabled();
    // A board has to do something.
    const parts = () =>
      within(within(card).getByRole("list", { name: "Parts on the board" }))
        .queryAllByRole("listitem")
        .map((li) => `${li.querySelector(".bc-ec-guide-part")?.textContent} ${li.querySelector("select")?.value ?? 1}`);
    expect(parts()).toEqual(["DC motors 2"]);
    expect(card).toHaveTextContent("Uses 4 of the Pico's 26 pins.");
    // A board has to do something.
    await userEvent.click(within(card).getByRole("button", { name: "Remove DC motors" }));
    expect(parts()).toEqual([]);
    expect(within(card).getByRole("button", { name: /Pick my circuits/ })).toHaveAttribute("aria-disabled", "true");
    expect(card).toHaveTextContent("Add at least one thing for the board to do.");
    // Add to the list, say how many, or start from a ready one.
    await userEvent.selectOptions(within(card).getByLabelText("Add a part"), "servo");
    expect(parts()).toEqual(["Servos 4"]);
    await userEvent.selectOptions(within(card).getByLabelText("How many: Servos"), "8");
    expect(card).toHaveTextContent("Uses 8 of the Pico's 26 pins.");
    expect(within(card).getByLabelText("Add a part")).not.toHaveTextContent("Servos");
    await userEvent.click(within(card).getByRole("button", { name: "Line follower" }));
    expect(parts()).toEqual(["DC motors 2", "Line sensors 2"]);
    expect(within(card).getByRole("button", { name: /Pick my circuits/ })).not.toHaveAttribute("aria-disabled", "true");
  });

  it("shows only the tools a step needs, until you ask for them all", async () => {
    act(() => startGuide(emptyDesign()));
    setup();
    await screen.findByRole("group", { name: "What are you making? options" });
    const tools = screen.getByRole("toolbar", { name: "Schematic tools" });
    expect(within(tools).getByRole("button", { name: "Build a board" })).toHaveAttribute("aria-pressed", "true");
    expect(within(tools).getByRole("button", { name: /^Components/ })).toBeInTheDocument();
    expect(within(tools).queryByRole("button", { name: /^Wire/ })).toBeNull();
    await userEvent.click(within(bar()).getByRole("button", { name: "Show all tools" }));
    expect(within(tools).getByRole("button", { name: /^Wire/ })).toBeInTheDocument();
    await userEvent.click(within(bar()).getByRole("button", { name: "Hide the tools" }));
    expect(within(tools).queryByRole("button", { name: /^Wire/ })).toBeNull();
  });

  it("builds the circuit from the answers, makes the board and hands on to Lay it out", async () => {
    act(() => startGuide(emptyDesign()));
    const at = setup();
    const card = await screen.findByRole("group", { name: "What are you making? options" });
    await userEvent.selectOptions(within(card).getByLabelText("Brain"), "pico-w");
    await userEvent.selectOptions(within(card).getByLabelText("Add a part"), "qwiic");
    await userEvent.click(within(card).getByRole("button", { name: /Pick my circuits/ }));

    const circuit = await screen.findByRole("group", { name: "Your circuit options" }, { timeout: 20_000 });
    expect(at.labels).toEqual(["Build a circuit"]);
    const names = within(within(circuit).getByRole("list", { name: "Circuits" }))
      .getAllByRole("listitem")
      .map((li) => li.querySelector("strong")?.textContent);
    expect(names).toEqual(["Raspberry Pi Pico W", "Motor driver", "Two motor terminals", "Qwiic sensor port"]);
    expect(at.design()!.parts.length).toBeGreaterThan(5);
    expect(await within(circuit).findByText("The rules check found nothing wrong.")).toBeInTheDocument();
    expect(step("Your circuit")).toHaveAttribute("aria-current", "step");
    expect(step("Board shape")).toBeDisabled();

    await userEvent.click(within(circuit).getByRole("button", { name: /Looks right, make the board/ }));
    const shape = await screen.findByRole("group", { name: "Board shape options" });
    expect(at.labels).toEqual(["Build a circuit", "Push to PCB"]);
    const board = at.design()!.board!;
    expect(board.rules.preset).toBe("pcbway-2layer");
    expect(board.holes).toHaveLength(4);
    expect(eui.get().view).toBe("pcb");
    expect(shape).toHaveTextContent(/Your board is [\d.]+ × [\d.]+ mm\./);

    // Screw holes come off and go back on.
    await userEvent.click(within(shape).getByLabelText("Mounting holes"));
    expect(at.design()!.board!.holes).toHaveLength(0);
    await userEvent.click(within(shape).getByLabelText("Mounting holes"));
    expect(at.design()!.board!.holes).toHaveLength(4);

    await userEvent.click(within(shape).getByRole("button", { name: /Use this board/ }));
    expect(step("Lay it out")).toHaveAttribute("aria-current", "step");
    expect(eui.get().card).toBe("autoroute");
    expect(await screen.findByRole("group", { name: "Autoroute options" })).toBeInTheDocument();
    await userEvent.click(within(bar()).getByRole("button", { name: "Next" }));
    expect(eui.get().card).toBe("checks");
    await userEvent.click(within(bar()).getByRole("button", { name: "Next" }));
    expect(eui.get().card).toBe("order");
    await userEvent.click(within(bar()).getByRole("button", { name: "Finish" }));
    expect(screen.queryByRole("navigation", { name: "Build a board" })).toBeNull();
    // Leaving the path leaves the board as it is.
    expect(at.design()!.board).toBeDefined();
  }, 60_000);

  it("builds the circuit again from new answers, and says so first", async () => {
    act(() => startGuide(emptyDesign()));
    const at = setup();
    const first = await screen.findByRole("group", { name: "What are you making? options" });
    await userEvent.click(within(first).getByRole("button", { name: /Pick my circuits/ }));
    const circuit = await screen.findByRole("group", { name: "Your circuit options" }, { timeout: 20_000 });
    const before = at.design()!.parts.length;
    await userEvent.click(within(circuit).getByRole("button", { name: "Change my answers" }));
    const again = await screen.findByRole("group", { name: "What are you making? options" });
    expect(again).toHaveTextContent("This builds the circuit again. Undo brings it back.");
    await userEvent.selectOptions(within(again).getByLabelText("Add a part"), "servo");
    expect(again).toHaveTextContent("USB power runs one or two small servos.");
    await userEvent.click(within(again).getByRole("button", { name: /Pick my circuits/ }));
    await screen.findByRole("group", { name: "Your circuit options" }, { timeout: 20_000 });
    expect(at.design()!.parts.length).toBeGreaterThan(before);
    expect(at.design()!.parts.filter((p) => /^A\d/.test(p.ref))).toHaveLength(1);
  }, 60_000);

  it("picks up a schematic of your own where it has got to, and never rebuilds it", async () => {
    // Parts, no board: the circuit step.
    const own = placePart(emptyDesign(), emptyDesign().sheets[0]!.id, BASICS.resistor!(), { x: 0, y: 0 }).design;
    const sheet = own.sheets[0]!.id;
    const d = placePart(own, sheet, BASICS.led!(), { x: 25.4, y: 0 }).design;
    act(() => startGuide(d));
    const at = setup(d);
    const circuit = await screen.findByRole("group", { name: "Your circuit options" });
    expect(circuit).toHaveTextContent("Your schematic has 2 parts. The path carries on from them.");
    expect(within(circuit).queryByRole("button", { name: "Change my answers" })).toBeNull();
    await userEvent.click(step("What you are making"));
    const first = await screen.findByRole("group", { name: "What are you making? options" });
    expect(first).toHaveTextContent("Your schematic already has parts");
    await userEvent.click(within(first).getByRole("button", { name: /Next/ }));
    expect(at.labels).toEqual([]);
    // With a board: laying out.
    act(() => eui.reset());
    act(() => startGuide(pushToBoard(d).design));
    expect(eui.get().guide?.step).toBe(3);
    expect(eui.get().view).toBe("pcb");
  });

  it("leaves with Esc or the toolbar button, and comes back from the ribbon", async () => {
    act(() => startGuide(emptyDesign()));
    setup();
    await screen.findByRole("group", { name: "What are you making? options" });
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("navigation", { name: "Build a board" })).toBeNull();
    expect(screen.getByText("Start with a part.")).toBeInTheDocument();
    render(<ElectronicsRibbon />);
    await userEvent.click(screen.getAllByRole("button", { name: "Build a board" })[0]!);
    expect(await screen.findByRole("navigation", { name: "Build a board" })).toBeInTheDocument();
    await userEvent.click(screen.getAllByRole("button", { name: "Build a board" })[0]!);
    expect(screen.queryByRole("navigation", { name: "Build a board" })).toBeNull();
  });
});
