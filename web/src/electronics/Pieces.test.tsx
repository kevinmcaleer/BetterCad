import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { emptyDesign, type ElectronicsDesign } from "@bettercad/electronics";
import type { EEdit } from "./actions";
import ElectronicsView, { ElectronicsRibbon } from "./Electronics";
import { eui } from "./ui";

// The starter library is fetched in the app; here it is read from the file the app would fetch.
vi.mock("./starter", async () => {
  const { readFileSync } = await import("node:fs");
  const { join } = await import("node:path");
  const pack = JSON.parse(readFileSync(join(__dirname, "../../../packages/electronics/library/starter.json"), "utf8")) as unknown;
  return { loadStarter: () => Promise.resolve(pack), basicsPack: () => pack };
});

function setup() {
  let design: ElectronicsDesign | undefined;
  const labels: string[] = [];
  const view = () => (
    <>
      <ElectronicsRibbon />
      <ElectronicsView design={design} edit={edit} />
    </>
  );
  const edit: EEdit = (change, label) => {
    design = change(design ?? emptyDesign());
    labels.push(label);
    ui.rerender(view());
  };
  const ui = render(view());
  return { labels, design: () => design };
}

afterEach(() => eui.reset());

describe("the Pieces stage (#1081)", () => {
  it("takes a description of the robot to Ask AI (#1094)", async () => {
    const user = userEvent.setup();
    const asked: string[] = [];
    render(
      <>
        <ElectronicsRibbon />
        <ElectronicsView design={undefined} edit={() => {}} onDescribe={(t) => asked.push(t)} />
      </>,
    );
    await user.click(screen.getByRole("tab", { name: "Pieces" }));
    const build = await screen.findByRole("button", { name: "Build it with AI" });
    await user.type(
      screen.getByRole("textbox", { name: "Describe your robot" }),
      " A robot with two 6 V DC motors, a LiPo battery and an ultrasonic range finder ",
    );
    await user.click(build);
    expect(asked).toEqual(["A robot with two 6 V DC motors, a LiPo battery and an ultrasonic range finder"]);
  });

  it("is the first view on the switcher, and Schematic leaves it", async () => {
    const user = userEvent.setup();
    setup();
    const tabs = within(screen.getByRole("tablist", { name: "Electronics views" })).getAllByRole("tab");
    expect(tabs.map((t) => t.textContent)).toEqual(["Pieces", "Schematic", "PCB", "3D"]);
    await user.click(screen.getByRole("tab", { name: "Pieces" }));
    expect(screen.getByRole("tab", { name: "Pieces" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tab", { name: "Schematic" })).toHaveAttribute("aria-selected", "false");
    expect(await screen.findByRole("region", { name: "Pieces" })).toBeInTheDocument();
    // No wire tools here: only the tools that work on the whole circuit.
    expect(screen.queryByRole("button", { name: /^Wire/ })).not.toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: /Push to PCB/ }).length).toBeGreaterThan(0);
    await user.click(screen.getByRole("tab", { name: "Schematic" }));
    expect(screen.queryByRole("region", { name: "Pieces" })).not.toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Schematic" })).toHaveAttribute("aria-selected", "true");
  });

  it("builds a robot from pieces: a brain, motors, the supply they ask for, then joined", async () => {
    const user = userEvent.setup();
    const { labels, design } = setup();
    await user.click(screen.getByRole("tab", { name: "Pieces" }));
    await user.click(await screen.findByRole("button", { name: "Add a Raspberry Pi Pico 2" }));
    expect(await screen.findByRole("article", { name: "Raspberry Pi Pico 2" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /^Two DC motors \(DRV8833\)/ }));
    const motors = await screen.findByRole("article", { name: "Two DC motors (DRV8833)" });
    // Its four direction pins went to the Pico by themselves; its motor supply is owed.
    expect(within(motors).getAllByText(/GPIO\d+$/).length).toBeGreaterThanOrEqual(4);
    expect(within(motors).getByText("Not joined")).toBeInTheDocument();
    const left = screen.getByRole("heading", { name: "Left to do" }).parentElement!;
    expect(within(left).getByText("Two DC motors (DRV8833) needs VM joined (2.7 to 10.8 V, 2.4 A).")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Make the board" })).not.toBeInTheDocument();
    expect(screen.getByText(/of 26 used|of \d+ used/)).toBeInTheDocument();

    // Nothing on the board gives 2.4 A, so a supply piece is offered; once it is there, the motors can be joined to it.
    const supply = within(left).getAllByRole("button", { name: /^Add / })[0]!;
    const name = supply.textContent!.replace(/^Add /, "");
    await user.click(supply);
    expect(await screen.findByRole("article", { name })).toBeInTheDocument();
    await user.click(await within(left).findByRole("button", { name: `Join to ${name}` }));
    expect(within(screen.getByRole("article", { name: "Two DC motors (DRV8833)" })).queryByText("Not joined")).not.toBeInTheDocument();
    expect(labels).toEqual(expect.arrayContaining(["Add Raspberry Pi Pico 2", "Add Two DC motors (DRV8833)", `Add ${name}`, `Join to ${name}`]));

    // Removing a piece takes its parts off the schematic too.
    const before = design()!.parts.length;
    await user.click(screen.getByRole("button", { name: "Remove Two DC motors (DRV8833)" }));
    expect(screen.queryByRole("article", { name: "Two DC motors (DRV8833)" })).not.toBeInTheDocument();
    expect(design()!.parts.length).toBeLessThan(before);
  });

  it("takes an ESP32-C3 board as the brain, and hands out only its eight free pins (#1086)", async () => {
    const user = userEvent.setup();
    setup();
    await user.click(screen.getByRole("tab", { name: "Pieces" }));
    await user.click(await screen.findByRole("button", { name: /^ESP32-C3-DevKitM-1/ }));
    expect(await screen.findByRole("article", { name: "ESP32-C3-DevKitM-1" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /^Two DC motors \(DRV8833\)/ }));
    const motors = await screen.findByRole("article", { name: "Two DC motors (DRV8833)" });
    const pins = within(motors)
      .getAllByText(/ IO\d+$/)
      .map((e) => e.textContent!.split(" ").pop()!);
    expect(pins.length).toBeGreaterThanOrEqual(4);
    for (const name of pins) expect(["IO0", "IO1", "IO3", "IO4", "IO5", "IO6", "IO7", "IO10"]).toContain(name);
    expect(screen.getByText(new RegExp(`${pins.length} of 8 used`))).toBeInTheDocument();
  });

  it("takes an Arduino Nano ESP32 as the brain, with 22 pins to hand out (#1086)", async () => {
    const user = userEvent.setup();
    setup();
    await user.click(screen.getByRole("tab", { name: "Pieces" }));
    await user.click(await screen.findByRole("button", { name: /^Arduino Nano ESP32/ }));
    expect(await screen.findByRole("article", { name: "Arduino Nano ESP32" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /^Two DC motors \(DRV8833\)/ }));
    const motors = await screen.findByRole("article", { name: "Two DC motors (DRV8833)" });
    const pins = within(motors)
      .getAllByText(/ [AD]\d+$/)
      .map((e) => e.textContent!.split(" ").pop()!);
    expect(pins.length).toBeGreaterThanOrEqual(4);
    expect(screen.getByText(new RegExp(`${pins.length} of 22 used`))).toBeInTheDocument();
  });

  it("takes an Arduino Nano RP2040 Connect as the brain, with 20 pins to hand out (#1086)", async () => {
    const user = userEvent.setup();
    setup();
    await user.click(screen.getByRole("tab", { name: "Pieces" }));
    await user.click(await screen.findByRole("button", { name: /^Arduino Nano RP2040 Connect/ }));
    expect(await screen.findByRole("article", { name: "Arduino Nano RP2040 Connect" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /^Two DC motors \(DRV8833\)/ }));
    const motors = await screen.findByRole("article", { name: "Two DC motors (DRV8833)" });
    const pins = within(motors)
      .getAllByText(/ [AD]\d+(\/\w+)?$/)
      .map((e) => e.textContent!.split(" ").pop()!.split("/")[0]!);
    expect(pins.length).toBeGreaterThanOrEqual(5);
    expect(pins).not.toContain("D0");
    expect(screen.getByText(new RegExp(`${pins.length} of 20 used`))).toBeInTheDocument();
  });

  it("takes an Arduino Nano Every as the brain, with 22 pins to hand out (#1086)", async () => {
    const user = userEvent.setup();
    setup();
    await user.click(screen.getByRole("tab", { name: "Pieces" }));
    await user.click(await screen.findByRole("button", { name: /^Arduino Nano Every/ }));
    expect(await screen.findByRole("article", { name: "Arduino Nano Every" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /^Two DC motors \(DRV8833\)/ }));
    const motors = await screen.findByRole("article", { name: "Two DC motors (DRV8833)" });
    const pins = within(motors)
      .getAllByText(/ [AD]\d+(\/\w+)?$/)
      .map((e) => e.textContent!.split(" ").pop()!.split("/")[0]!);
    expect(pins.length).toBeGreaterThanOrEqual(5);
    expect(screen.getByText(new RegExp(`${pins.length} of 22 used`))).toBeInTheDocument();
  });

  it("saves the pins by name and a starter program once pieces are on pins (#1089)", async () => {
    const user = userEvent.setup();
    const saved: { name: string; text: Promise<string> }[] = [];
    const make = vi.fn((b: Blob) => {
      saved.push({
        name: "",
        text: new Promise((done) => {
          const r = new FileReader();
          r.onload = () => done(String(r.result));
          r.readAsText(b);
        }),
      });
      return "blob:x";
    });
    Object.assign(URL, { createObjectURL: make, revokeObjectURL: vi.fn() });
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      saved.at(-1)!.name = this.download;
    });
    setup();
    await user.click(screen.getByRole("tab", { name: "Pieces" }));
    await user.click(await screen.findByRole("button", { name: "Add a Raspberry Pi Pico 2" }));
    expect(screen.queryByRole("button", { name: "Save pins.py" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /^Two DC motors \(DRV8833\)/ }));
    await user.click(await screen.findByRole("button", { name: "Save pins.py" }));
    expect(await screen.findByText(/^Saved pins\.py with \d+ pins by name\./)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Save a starter program" }));
    expect(await screen.findByText(/^Saved main\.py\./)).toBeInTheDocument();
    expect(saved.map((f) => f.name)).toEqual(["pins.py", "main.py"]);
    expect(await saved[0]!.text).toMatch(/^MD1_AIN1 = \d+$/m);
    expect(await saved[1]!.text).toContain("def md1_drv8833(speed=0.5, seconds=1):");
    click.mockRestore();
  });

  it("offers the robot made from pieces while the stage is empty (#1092)", async () => {
    const user = userEvent.setup();
    const onSample = vi.fn();
    render(<ElectronicsView design={undefined} edit={() => {}} onSample={onSample} />);
    await user.click(screen.getByRole("tab", { name: "Pieces" }));
    await user.click(await screen.findByRole("button", { name: "Open a robot made from pieces" }));
    expect(onSample).toHaveBeenCalledWith("robot-blocks");
  });

  it("sorts the shelf by kind of piece, and says each piece's kind on its card (#1088)", async () => {
    const user = userEvent.setup();
    setup();
    await user.click(screen.getByRole("tab", { name: "Pieces" }));
    const kinds = within(await screen.findByRole("group", { name: "Kind of piece" }));
    expect(kinds.getAllByRole("button").map((b) => b.textContent)).toEqual(["All", "Control", "Power", "Motion", "Sensor", "IO", "Filter"]);
    await user.click(kinds.getByRole("button", { name: "Filter" }));
    expect(screen.getByRole("button", { name: /^Low-pass filter/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Two DC motors \(DRV8833\)/ })).toBeNull();
    await user.click(kinds.getByRole("button", { name: "Motion" }));
    await user.click(screen.getByRole("button", { name: /^Two DC motors \(DRV8833\)/ }));
    const card = await screen.findByRole("article", { name: "Two DC motors (DRV8833)" });
    expect(within(card).getByText("MD1 · Motion")).toBeInTheDocument();
  });
});
