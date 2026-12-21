import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { BASICS, changePart, emptyDesign, placePart, type ElectronicsDesign } from "@bettercad/electronics";
import type { EEdit } from "./actions";
import PartsTable, { fillColumn, tableRows } from "./PartsTable";

function three(): ElectronicsDesign {
  let d = emptyDesign();
  d = placePart(d, "sh1", BASICS.resistor!(), { x: 0, y: 0 }).design;
  d = placePart(d, "sh1", BASICS.capacitor!(), { x: 10, y: 0 }).design;
  d = placePart(d, "sh1", BASICS.resistor!(), { x: 20, y: 0 }).design;
  return placePart(d, "sh1", BASICS.gnd!(), { x: 30, y: 0 }).design;
}

function setup(start: ElectronicsDesign) {
  let design = start;
  const labels: string[] = [];
  const view = () => <PartsTable design={design} edit={edit} onClose={() => undefined} />;
  const edit: EEdit = (change, label) => {
    design = change(design);
    labels.push(label);
    ui.rerender(view());
  };
  const ui = render(view());
  return { labels, design: () => design };
}

describe("the parts table", () => {
  it("lists the real parts in name order", () => {
    setup(three());
    expect(screen.getAllByRole("rowheader").map((r) => r.textContent)).toEqual(["C1", "R1", "R2"]);
  });

  it("changes a value, reading shorthand, when you leave the cell", async () => {
    const { labels, design } = setup(three());
    const value = screen.getByLabelText("Value of R2");
    await userEvent.clear(value);
    await userEvent.type(value, "4k7{Enter}");
    expect(labels).toEqual(["Change R2"]);
    expect(design().parts.find((p) => p.ref === "R2")!.value).toBe("4.7 kΩ");
  });

  it("fills the rows below from a pasted column, as one step", () => {
    const { labels, design } = setup(three());
    fireEvent.paste(screen.getByLabelText("LCSC number of R1"), { clipboardData: { getData: () => "C25804\r\nC17414\r\nC99999\n" } });
    expect(labels).toEqual(["Paste 2 values"]);
    expect(design().parts.map((p) => [p.ref, p.supplier?.lcsc])).toEqual([
      ["R1", "C25804"],
      ["C1", undefined],
      ["R2", "C17414"],
      ["#PWR1", undefined],
    ]);
  });

  it("marks a part as not fitted", async () => {
    const { design } = setup(three());
    await userEvent.click(screen.getByLabelText("C1 is fitted"));
    expect(design().parts.find((p) => p.ref === "C1")!.fitted).toBe(false);
  });

  it("skips blank lines of a pasted column", () => {
    const d = three();
    const ids = tableRows(d).map((p) => p.id);
    const next = fillColumn(d, ids, "mpn", ["", "RC0603", ""]);
    expect(tableRows(next).map((p) => p.supplier?.mpn)).toEqual([undefined, "RC0603", undefined]);
  });

  it("suggests numbers for common resistors and capacitors, and marks them Suggested until you type your own (#661, #937)", async () => {
    // 0603 parts at their starting values: 10 kΩ and 100 nF are both common.
    const start = three();
    const small = start.parts.reduce((d, p) => {
      const pkg = d.defs[p.def]?.packages.findIndex((k) => k.footprint.name.includes("0603")) ?? -1;
      return pkg >= 0 ? changePart(d, p.id, { pkg }) : d;
    }, start);
    const { labels, design } = setup(small);
    expect(screen.getByRole("status")).toHaveTextContent(
      /^C1, R1 and R2 have suggested common parts, read from JLCPCB on \d{4}-\d{2}-\d{2} or since\. Check each suits your circuit: C1 is ±10%, 50 V, X7R/,
    );
    // The suggestion shows in the cell, marked, and nothing is written to the part until somebody types.
    const lcsc = screen.getByLabelText("LCSC number of R1");
    expect(lcsc).toHaveValue("C25804");
    expect(screen.getByLabelText("Maker's part number of R1")).toHaveValue("0603WAF1002T5E");
    const row = () => within(screen.getByRole("row", { name: /^R1 / }));
    expect(row().getAllByText("Suggested")).toHaveLength(2);
    expect(design().parts.find((p) => p.ref === "R1")!.supplier).toBeUndefined();
    await userEvent.clear(lcsc);
    await userEvent.type(lcsc, "C99999{Enter}");
    expect(labels).toEqual(["Change R1"]);
    expect(design().parts.find((p) => p.ref === "R1")!.supplier).toEqual({ lcsc: "C99999" });
    // Your number is never paired with the common part's maker's number.
    expect(row().queryByText("Suggested")).toBeNull();
    expect(screen.getByLabelText("Maker's part number of R1")).toHaveValue("");
    expect(screen.getByRole("status")).toHaveTextContent(/^C1 and R2 have suggested common parts/);
  });

  it("makes a variant and changes only that build's fitted parts and values (#758)", async () => {
    const { labels, design } = setup(three());
    await userEvent.click(screen.getByRole("button", { name: "New variant" }));
    expect(screen.getByLabelText("Build")).toHaveDisplayValue("Variant");
    await userEvent.click(screen.getByLabelText("R1 is fitted"));
    const value = screen.getByLabelText("Value of R2");
    await userEvent.clear(value);
    await userEvent.type(value, "4k7{Enter}");
    expect(labels).toEqual(["New variant", "Change R1 in Variant", "Change R2 in Variant"]);
    expect(screen.getByText(/^Variant changes R1 not fitted and R2 4.7 kΩ/)).toBeInTheDocument();
    // The drawing keeps its own.
    const r1 = design().parts.find((p) => p.ref === "R1")!;
    expect(r1.fitted).toBeUndefined();
    await userEvent.selectOptions(screen.getByLabelText("Build"), "As drawn");
    expect(screen.getByLabelText("R1 is fitted")).toBeChecked();
  });
});
