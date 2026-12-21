import { describe, expect, it } from "vitest";
import { buildBlock, placeBlock } from "./blocks";
import { lookup } from "./blocks.test";
import { fixGroup, groupChecks } from "./checkGroups";
import { joinI2c } from "./connect";
import { placePart, removeParts } from "./edit";
import { check } from "./erc";
import { STARTER_BLOCKS } from "./library/blocks";
import { emptyDesign, type ElectronicsDesign } from "./model";
import { netlist } from "./nets";
import { NO_SUPPLY, PULL_UP, addPullUps } from "./pullups";

/** A Pico and a Qwiic socket joined by I2C, with the socket's own pull-ups taken out. */
function bare(module = "pico"): ElectronicsDesign {
  const pico = placePart(emptyDesign(), "sh1", lookup(module)!, { x: 0, y: 0 }).design;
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
const pulls = (d: ElectronicsDesign) => groupChecks(check(d)).find((g) => g.rule === "i2c-pullups");

describe("adding missing I2C pull-ups (#940)", () => {
  it("puts a 4.7 kΩ resistor from each line to 3.3 V, and the warning goes", () => {
    const d = bare();
    const group = pulls(d)!;
    expect(group.results).toHaveLength(2);
    expect(group.fix).toBe("pull-ups");
    const fixed = fixGroup(d, group, { resistor: lookup("resistor")! });
    if (typeof fixed === "string") throw new Error(fixed);
    const added = fixed.parts.filter((p) => !d.parts.some((x) => x.id === p.id));
    expect(added.map((p) => p.value)).toEqual([PULL_UP, PULL_UP]);
    expect(pulls(fixed)).toBeUndefined();
    // Each resistor runs from its line to the net the Pico's 3.3 V output is on, and nothing else was joined.
    const nl = netlist(fixed);
    const supply = nl.nets.find((n) => n.pins.some((p) => /^3V3/.test(p.name) && p.type === "power_out"))!;
    for (const r of added) expect(supply.pins.filter((p) => p.part === r.id)).toHaveLength(1);
    expect(nl.nets.filter((n) => n.pins.some((p) => added.some((r) => r.id === p.part)))).toHaveLength(3);
    expect(check(fixed).filter((r) => r.level === "error" && !check(d).some((x) => x.key === r.key))).toEqual([]);
  });

  it("pulls up to a 3.3 V regulator block's output where there is no module", () => {
    const block = (d: ElectronicsDesign, id: string, at: [number, number]) =>
      placeBlock(
        d,
        "sh1",
        buildBlock(
          STARTER_BLOCKS.find((b) => b.id === id)!,
          lookup,
        ),
        at,
      ).design;
    let d = block(block(emptyDesign(), "qwiic", [0, 0]), "reg-3v3-linear", [120, 0]);
    d = removeParts(
      d,
      d.parts.filter((p) => /^R\d/.test(p.ref) && p.value === PULL_UP).map((p) => p.id),
    );
    const fixed = addPullUps(d, ["QW1.SDA", "QW1.SCL"], lookup("resistor")!);
    if (typeof fixed === "string") throw new Error(fixed);
    const added = fixed.parts.filter((p) => !d.parts.some((x) => x.id === p.id));
    const out = netlist(fixed).nets.find((n) => /^[A-Z0-9]+\.3V3$/.test(n.name) && n.pins.some((p) => added.some((r) => r.id === p.part)))!;
    expect(out.pins.filter((p) => added.some((r) => r.id === p.part))).toHaveLength(2);
    // It is the regulator's net, not the socket's own 3.3 V input.
    expect(out.name).not.toBe("QW1.3V3");
  });

  it("says so when there is no 3.3 V to pull up to, and changes nothing", () => {
    const d = bare();
    const none = removeParts(
      d,
      d.parts.filter((p) => /pico/i.test(d.defs[p.def]!.name)).map((p) => p.id),
    );
    const group = pulls(none)!;
    expect(fixGroup(none, group, { resistor: lookup("resistor")! })).toBe(NO_SUPPLY);
  });
});
