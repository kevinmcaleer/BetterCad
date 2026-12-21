import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BASICS, addWire, emptyDesign, inflate, placePart, removeParts, type ElectronicsDesign, type LibraryPack } from "@bettercad/electronics";
import { buildBlock, placeBlock } from "@bettercad/electronics/blocks";
import { joinI2c } from "@bettercad/electronics/connect";
import { STARTER_BLOCKS } from "@bettercad/electronics/library/blocks";
import type { EEdit } from "./actions";
import ChecksCard from "./Checks";
import { eui } from "./ui";

/** A resistor with one end wired off to nowhere and the other left open. */
function loose(): ElectronicsDesign {
  const d = placePart(emptyDesign(), "sh1", BASICS.resistor!(), { x: 0, y: 0 }).design;
  return addWire(d, "sh1", [0, 3.81], [10.16, 3.81]);
}

function setup(start: ElectronicsDesign, readOnly = false) {
  let design = start;
  const labels: string[] = [];
  const view = () => <ChecksCard design={design} edit={edit} readOnly={readOnly} onClose={() => labels.push("closed")} />;
  const edit: EEdit = (change, label) => {
    design = change(design);
    labels.push(label);
    ui.rerender(view());
  };
  const ui = render(view());
  return { labels, design: () => design };
}

vi.mock("./starter", async () => {
  const { readFileSync: read } = await import("node:fs");
  const { join: at } = await import("node:path");
  const pack = JSON.parse(read(at(__dirname, "../../../packages/electronics/library/starter.json"), "utf8")) as unknown;
  return { loadStarter: () => Promise.resolve(pack) };
});

/** A Pico and a Qwiic socket joined by I2C, with the socket's own pull-ups taken out. */
function noPullUps(): ElectronicsDesign {
  const pack = JSON.parse(readFileSync(join(__dirname, "../../../packages/electronics/library/starter.json"), "utf8")) as LibraryPack;
  const lookup = (id: string) => {
    const p = pack.parts.find((x) => x.id === id);
    return p && inflate(pack, p);
  };
  const pico = placePart(emptyDesign(), "sh1", lookup("pico")!, { x: 0, y: 0 }).design;
  const qwiic = placeBlock(
    pico,
    "sh1",
    buildBlock(
      STARTER_BLOCKS.find((b) => b.id === "qwiic")!,
      lookup,
    ),
    [60, 40],
  ).design;
  const d = joinI2c(qwiic, "sh1", qwiic.sheets[0]!.groups![0]!.id).design;
  return removeParts(
    d,
    d.parts.filter((p) => /^R\d/.test(p.ref)).map((p) => p.id),
  );
}

afterEach(() => act(() => eui.reset()));

describe("the rules check card", () => {
  it("says so when there is nothing to check or nothing wrong", () => {
    setup(emptyDesign());
    expect(screen.getByRole("status")).toHaveTextContent("Nothing to check yet. Place some parts first.");
  });

  it("lists what it found in plain words, and goes to one when it is clicked", async () => {
    setup(loose());
    expect(screen.getByRole("status")).toHaveTextContent("1 error and 1 warning to look at.");
    const list = screen.getByRole("list", { name: "Results" });
    const pin = within(list).getByRole("button", { name: /R1 pin 2 is not connected/ });
    expect(pin).toHaveTextContent("Wire it up, or mark it Not connected if you are leaving it open on purpose.");
    await userEvent.click(pin);
    expect(eui.get().spot).toMatchObject({ sheet: "sh1", at: [0, -3.81] });
    expect(eui.get().selected).toHaveLength(1);
    expect(pin).toHaveAttribute("aria-current", "true");
    // Next steps on to the wire's open end, and round again.
    await userEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(eui.get().spot).toMatchObject({ at: [10.16, 3.81] });
    await userEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(eui.get().spot).toMatchObject({ at: [0, -3.81] });
  });

  it("waives a result with a note and brings it back", async () => {
    const { labels, design } = setup(loose());
    const first = within(screen.getByRole("list", { name: "Results" })).getAllByRole("listitem")[0]!;
    // Waive is not the first button any more: it is in the result's More menu (#940).
    expect(within(first).queryByRole("button", { name: "Waive" })).toBeNull();
    await userEvent.click(within(first).getByRole("button", { name: "More" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Waive it, with a note" }));
    await userEvent.type(screen.getByLabelText("Why it is fine"), "Test point{Enter}");
    expect(labels).toEqual(["Waive a check"]);
    expect(design().checks?.waived).toEqual({ "pin-open:R1.2": "Test point" });
    expect(screen.getByRole("status")).toHaveTextContent("1 warning to look at. 1 waived.");
    expect(screen.getByRole("button", { name: /Waived.*Test point/ })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Bring back" }));
    expect(design().checks?.waived).toEqual({});
  });

  it("fixes a cause in one step: open pins are marked not connected (#940)", async () => {
    const { labels, design } = setup(loose());
    await userEvent.click(screen.getByRole("button", { name: "Mark not connected" }));
    expect(labels).toEqual(["Mark pins not connected"]);
    expect(design().sheets[0]!.noConnects).toHaveLength(1);
    expect(screen.getByRole("status")).toHaveTextContent("1 warning to look at.");
  });

  it("adds the pull-ups an I2C bus is missing, as one step (#940)", async () => {
    const { labels, design } = setup(noPullUps());
    const before = design().parts.length;
    expect(screen.getByText("2 I2C buses have no pull-ups, or too many.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Add pull-ups" }));
    await vi.waitFor(() => expect(labels).toEqual(["Add I2C pull-ups"]));
    expect(
      design()
        .parts.slice(before)
        .map((p) => p.value),
    ).toEqual(["4.7 kΩ", "4.7 kΩ"]);
    expect(screen.queryByRole("button", { name: "Add pull-ups" })).not.toBeInTheDocument();
  });

  it("lets each rule be an error, a warning or ignored, kept with the model", async () => {
    const { design } = setup(loose());
    await userEvent.click(screen.getByRole("button", { name: "Choose the rules" }));
    await userEvent.selectOptions(screen.getByLabelText("A wire ends in mid air"), "Ignore");
    expect(design().checks?.levels).toEqual({ "wire-open": "ignore" });
    expect(screen.getByRole("status")).toHaveTextContent("1 error to look at.");
  });

  it("shows results without the ways to change them on a shared model", () => {
    setup(loose(), true);
    expect(screen.getByRole("list", { name: "Results" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "More" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Mark not connected" })).toBeNull();
  });

  it("has a pin table that steps a pair from fine to a warning to an error, and resets (#738)", async () => {
    const s = setup(loose());
    await userEvent.click(screen.getByRole("button", { name: "Choose the rules" }));
    const table = screen.getByRole("table", { name: "Pin types that meet" });
    expect(within(table).getByRole("button", { name: "Output with output: an error" })).toBeInTheDocument();
    await userEvent.click(within(table).getByRole("button", { name: "Passive with input: fine" }));
    expect(s.design().checks?.pins).toEqual({ "input|passive": "warning" });
    await userEvent.click(within(table).getByRole("button", { name: "Passive with input: a warning" }));
    expect(s.design().checks?.pins).toEqual({ "input|passive": "error" });
    await userEvent.click(screen.getByRole("button", { name: "Reset" }));
    expect(s.design().checks).not.toHaveProperty("pins");
    expect(s.labels).toEqual(["Change the pin table", "Change the pin table", "Reset the pin table"]);
  });
});
