import { describe, expect, it } from "vitest";
import { ampsPoints, netAmps, overBudget, widthFor } from "../amps";
import { buildBlock, placeBlock } from "../blocks";
import { lookup } from "../blocks.test";
import { boardPads } from "../board";
import { fixGroup, groupChecks } from "../checkGroups";
import { joinPoint } from "../connect";
import { placePart } from "../edit";
import { check } from "../erc";
import { STARTER_BLOCKS } from "../library/blocks";
import { emptyDesign, type ElectronicsDesign, type P2 } from "../model";
import { netlist, placedPins } from "../nets";
import { robotBlocksBoard } from "../sampleBlocks";
import { BOARD_RULES, checkBoard } from "./drc";
import { CAP_REACH, farads, widenForAmps } from "./robot";

const found = (d: ElectronicsDesign, rule: string) => checkBoard(d).filter((r) => r.rule === rule);
const move = (d: ElectronicsDesign, ref: string, to: P2): ElectronicsDesign => {
  const id = d.parts.find((p) => p.ref === ref)!.id;
  return { ...d, board: { ...d.board!, placements: d.board!.placements.map((p) => (p.part === id ? { ...p, x: to[0], y: to[1] } : p)) } };
};
/** A straight 0.25 mm track between the first two pads of a net. */
const thinTrack = (d: ElectronicsDesign, net: string, width = 0.25): ElectronicsDesign => {
  const [a, b] = boardPads(d).filter((p) => p.net === net);
  return { ...d, board: { ...d.board!, tracks: [...d.board!.tracks, { id: "seed", net, layer: "top", width, pts: [a!.at, b!.at] }] } };
};

describe("the currents blocks state (#945)", () => {
  it("reads a capacitor's value", () => {
    expect(farads("100 nF")).toBeCloseTo(1e-7, 12);
    expect(farads("4.7 µF")).toBeCloseTo(4.7e-6, 12);
    expect(farads("10 kΩ")).toBeNull();
  });

  it("gives every placed point the current its block states", () => {
    const d = robotBlocksBoard();
    const points = ampsPoints(d);
    expect(points.find((p) => p.point === "A+")).toMatchObject({ kind: "load", amps: 1.2 });
    expect(points.find((p) => p.point === "VM")).toMatchObject({ kind: "power-in", amps: 2.4 });
    // A net carries its hungriest block's draw, and never more than its supply gives: the boost gives 1 A.
    const nets = netAmps(d);
    const five = points.find((p) => p.point === "VM")!.net;
    expect(nets.get(five)!.amps).toBe(1);
    expect(nets.get(points.find((p) => p.point === "A+")!.net)!.amps).toBe(1.2);
    expect(widthFor(1.2)).toBe(0.4);
  });

  it("says when a supply is asked for more than it gives", () => {
    const d = robotBlocksBoard();
    const [over] = overBudget(d);
    expect(over).toMatchObject({ gives: 1 });
    expect(over!.asked).toBeCloseTo(6.4, 6);
    const line = check(d).find((r) => r.rule === "block-amps")!;
    expect(line.level).toBe("warning");
    expect(line.text).toMatch(/gives about 1 A, but .* can ask for 6\.4 A with everything running at once\./);
  });

  it("says when a servo signal is on a pin that cannot pulse", () => {
    const pico = placePart(emptyDesign(), "sh1", lookup("pico")!, { x: 0, y: 0 });
    const placed = placeBlock(
      pico.design,
      "sh1",
      buildBlock(
        STARTER_BLOCKS.find((b) => b.id === "servo-headers")!,
        lookup,
      ),
      [80, 40],
    );
    const sheet = placed.design.sheets[0]!;
    const at = (name: string): P2 => {
      const l = sheet.labels.find((x) => x.id === sheet.groups![0]!.block!.points.find((p) => p.name === name)!.label)!;
      return [l.x, l.y];
    };
    const pins = placedPins(placed.design).filter((p) => p.part === pico.part.id);
    const run = pins.find((p) => p.name === "RUN")!;
    const gp = pins.find((p) => p.name === "GPIO2")!;
    const bad = joinPoint(placed.design, "sh1", at("S1"), run.at);
    const good = joinPoint(placed.design, "sh1", at("S1"), gp.at);
    expect(check(bad).find((r) => r.rule === "pwm-pin")?.text).toMatch(/S1 needs a pin that can pulse \(PWM\), but .*RUN pin cannot\./);
    expect(check(good).some((r) => r.rule === "pwm-pin")).toBe(false);
  });
});

describe("robot checks on the board (#945)", () => {
  const start = robotBlocksBoard();
  const motor = ampsPoints(start).find((p) => p.point === "A+")!.net;

  it("has a name and a level for each", () => {
    for (const id of ["track-amps", "cap-far", "connector-inside", "no-holes"]) expect(BOARD_RULES.find((r) => r.id === id)?.level).toBe("warning");
  });

  it("finds every seeded fault", () => {
    // A thin motor track, a decoupling capacitor dragged away, the USB socket in the middle, and no mounting holes.
    const pads = boardPads(start);
    const cap = start.parts.find((p) => /^C\d/.test(p.ref) && farads(p.value)! <= 22e-6 && found(move(start, p.ref, [-200, -200]), "cap-far").length)!;
    expect(cap).toBeDefined();
    const xs = start.board!.outline.map((c) => c.x);
    const ys = start.board!.outline.map((c) => c.y);
    const middle: P2 = [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2];
    let d = thinTrack(start, motor);
    d = move(d, cap.ref, [-200, -200]);
    d = move(d, "J1", middle);
    const rules = new Set(checkBoard(d).map((r) => r.rule));
    for (const id of ["track-amps", "cap-far", "connector-inside", "no-holes"]) expect(rules, id).toContain(id);
    expect(found(d, "track-amps")[0]!.text).toMatch(/is 0\.25 mm wide\. A\+ of .* carries up to 1\.2 A, which needs 0\.4 mm\./);
    expect(found(d, "cap-far")[0]!.text).toContain(`${cap.ref} (`);
    expect(found(d, "connector-inside").some((r) => r.key.endsWith(":J1"))).toBe(true);
    expect(pads.length).toBeGreaterThan(0);
  });

  it("is quiet about what is right", () => {
    expect(found(start, "track-amps")).toEqual([]);
    expect(found(thinTrack(start, motor, 0.4), "track-amps")).toEqual([]);
    const holed = { ...start, board: { ...start.board!, holes: [{ id: "h1", x: 3, y: 3, drill: 3.2 }] } };
    expect(found(holed, "no-holes")).toEqual([]);
    expect(CAP_REACH).toBe(15);
    // What Push to PCB placed is not flagged: a block's capacitors sit with its chip.
    expect(found(start, "cap-far")).toEqual([]);
  });

  it("widens a thin track where there is room, as one fix", () => {
    const d = thinTrack(start, motor);
    const group = groupChecks(checkBoard(d)).find((g) => g.rule === "track-amps")!;
    expect(group.fix).toBe("widen-amps");
    const done = widenForAmps(d);
    if (done.widened) {
      expect(done.design.board!.tracks.find((t) => t.id === "seed")!.width).toBe(0.4);
      expect(found(done.design, "track-amps")).toEqual([]);
      expect(fixGroup(d, group)).toEqual(done.design);
    } else expect(fixGroup(d, group)).toMatch(/no room/);
    expect(netlist(d).nets.length).toBeGreaterThan(0);
  });
});
