import { describe, expect, it } from "vitest";
import { buildBlock, placeBlock } from "../blocks";
import { lookup } from "../blocks.test";
import { fixGroup, groupChecks } from "../checkGroups";
import { joinAll, joinPoint, pointsJoined } from "../connect";
import { STARTER_BLOCKS } from "../library/blocks";
import { emptyDesign, type ElectronicsDesign } from "../model";
import { netAt, netlist, placedPins } from "../nets";
import { checkBoard } from "../pcb/drc";
import { setPlacement } from "../pcb/route";
import { movedFromStandard, standardChecks } from "./checks";
import { applyStandard, PI_HAT, unlockStandard, UNO_SHIELD, type BoardStandard } from "./index";

const spec = (id: string) => STARTER_BLOCKS.find((b) => b.id === id)!;
const made = (std: BoardStandard) => applyStandard(emptyDesign(), std, lookup)!.design;
/** Adds a block and joins it the way Join it for me would. */
function add(d: ElectronicsDesign, id: string, y = 0) {
  const placed = placeBlock(d, "sh1", buildBlock(spec(id), lookup), [120, y]);
  return { d: joinAll(placed.design, "sh1", placed.group!).design, raw: placed.design, group: placed.group! };
}
/** Wires a block's point to a host pin by the name printed on it, whatever Join it for me would say. */
function force(d: ElectronicsDesign, group: string, point: string, pinName: string) {
  const sheet = d.sheets[0]!;
  const g = sheet.groups!.find((x) => x.id === group)!;
  const from = pointsJoined(sheet, g).find((p) => p.point.name === point)!.at;
  const to = placedPins(d).find((p) => p.part === d.board!.standard!.host && p.name === pinName)!.at;
  const next = joinPoint(d, "sh1", from, to);
  expect(next, `${point} to ${pinName}`).not.toBe(d);
  return next;
}
const texts = (d: ElectronicsDesign) => standardChecks(d).map((f) => f.text);

describe("does it fit the standard (#959)", () => {
  it("has nothing to say about a shield joined by Join it for me", () => {
    let d = made(UNO_SHIELD);
    d = add(d, "drv8833").d;
    d = add(d, "button-led", 100).d;
    expect(texts(d)).toEqual([]);
  });

  it("says when the connector, outline or holes have moved, and Put it back fixes all three", () => {
    const open = unlockStandard(made(UNO_SHIELD));
    const host = open.board!.standard!.host!;
    let d = setPlacement(open, host, { x: 30, y: 10 });
    d = { ...d, board: { ...d.board!, outline: d.board!.outline.map((c) => ({ ...c, x: c.x * 1.1 })), holes: d.board!.holes.slice(1) } };
    expect(movedFromStandard(d)).toEqual(["outline", "connector", "holes"]);
    const found = checkBoard(d).filter((r) => r.rule === "standard");
    expect(found.map((r) => r.text).sort()).toEqual([
      "Arduino Uno headers has moved from where the Arduino Uno shield standard puts it, so the board will not plug in.",
      "The mounting holes no longer line up with the Arduino Uno's, so it cannot be screwed down.",
      "The outline no longer matches the Arduino Uno shield standard, so the board may foul the Arduino Uno or its case.",
    ]);
    const group = groupChecks(found).find((g) => g.rule === "standard")!;
    expect(group.title).toBe("The board does not fit what it plugs into in 3 ways.");
    expect(group.fix).toBe("put-back");
    const back = fixGroup(d, group) as ElectronicsDesign;
    expect(movedFromStandard(back)).toEqual([]);
    expect(back.board!.standard!.unlocked).toBeUndefined();
    expect(standardChecks(back)).toEqual([]);
  });

  it("finds a PWM signal on a pin that cannot pulse, and names pins that can", () => {
    const { raw, group } = add(made(UNO_SHIELD), "drv8833");
    const d = force(raw, group, "AIN1", "D2");
    const [f] = standardChecks(d);
    expect(f!.text).toMatch(/'s AIN1 needs PWM, which D2 on the Arduino Uno cannot do\.$/);
    expect(f!.fix).toBe("Move it to D3, D5, D6 or D9.");
  });

  it("moves a signal to a pin that can do the job, as one fix", () => {
    const { raw, group } = add(made(UNO_SHIELD), "drv8833");
    const d = force(raw, group, "AIN1", "D2");
    const g = groupChecks(checkBoard(d)).find((x) => x.rule === "standard")!;
    expect(g.fix).toBe("re-home");
    const fixed = fixGroup(d, g) as ElectronicsDesign;
    expect(texts(fixed)).toEqual([]);
    // The wire to D2 is gone and AIN1 is on the first free PWM pin.
    const on = (pin: string) => placedPins(fixed).find((p) => p.part === fixed.board!.standard!.host && p.name.split("/").includes(pin))!.at;
    const wired = (at: number[]) => fixed.sheets[0]!.wires.some((w) => [w.a, w.b].some((e) => e[0] === at[0] && e[1] === at[1]));
    expect(wired(on("D2"))).toBe(false);
    expect(wired(on("D3"))).toBe(true);
    // A wire something else shares is left for the person.
    const led = add(d, "button-led", -120);
    const shared = force(led.raw, led.group, "LED", "D2");
    const g2 = groupChecks(checkBoard(shared)).find((x) => x.rule === "standard")!;
    expect(fixGroup(shared, g2)).toMatch(/shares its wire with something else/);
  });

  it("adds the HAT ID memory and joins it, as one fix", () => {
    const bare = made(PI_HAT);
    const g = groupChecks(checkBoard(bare)).find((x) => x.rule === "standard-advice")!;
    expect(g.fix).toBe("add-id");
    expect(fixGroup(bare, g)).toMatch(/^The parts library did not load/);
    const fixed = fixGroup(bare, g, { block: buildBlock(spec("hat-id-memory"), lookup) }) as ElectronicsDesign;
    expect(texts(fixed)).toEqual([]);
    expect(fixed.sheets[0]!.groups!.map((x) => x.block?.def)).toEqual(["hat-id-memory"]);
  });

  it("finds PWM on D9 once servos are on the board", () => {
    const servo = add(made(UNO_SHIELD), "servo-headers");
    const { raw, group } = add(servo.d, "low-side-switch", 120);
    const d = force(raw, group, "IN", "D9");
    expect(texts(d).join(" ")).toMatch(/IN needs PWM, and D9 loses it while servos are on the board\./);
  });

  it("warns about D0 and D1, which can be waived", () => {
    const { raw, group } = add(made(UNO_SHIELD), "button-led");
    const d = force(raw, group, "LED", "D1/TX");
    const found = checkBoard(d).filter((r) => r.rule === "standard-advice");
    expect(found.map((r) => [r.level, r.text])).toEqual([["warning", "D1/TX is in use. Used by USB when you upload a sketch."]]);
  });

  it("finds a 3.3 V I2C block wired straight to the Uno's 5 V pins", () => {
    const { raw, group } = add(made(UNO_SHIELD), "qwiic");
    let d = force(raw, group, "SDA", "SDA/A4");
    d = force(d, group, "SCL", "SCL/A5");
    const found = standardChecks(d);
    expect(found).toHaveLength(1);
    expect(found[0]!.text).toMatch(/runs on 3\.3 V and is wired straight to the Arduino Uno's 5 V I2C pins/);
    expect(found[0]!.fix).toBe("Put the I2C level shifter block between them.");
  });

  it("adds the level shifter between them, as one fix", () => {
    const { raw, group } = add(made(UNO_SHIELD), "qwiic");
    let d = force(raw, group, "SDA", "SDA/A4");
    d = force(d, group, "SCL", "SCL/A5");
    const g = groupChecks(checkBoard(d)).find((x) => x.rule === "standard")!;
    expect(g.fix).toBe("add-shifter");
    expect(fixGroup(d, g)).toMatch(/^The parts library did not load/);
    const fixed = fixGroup(d, g, { block: buildBlock(spec("i2c-level-shifter"), lookup) }) as ElectronicsDesign;
    expect(texts(fixed)).toEqual([]);
    // The Qwiic socket's bus is on the shifter's 3.3 V side, and the Uno's on its 5 V side.
    const nl = netlist(fixed);
    const hostId = fixed.board!.standard!.host!;
    const sheet = fixed.sheets[0]!;
    const netOf = (grp: string, point: string) =>
      netAt(
        nl,
        sheet.id,
        pointsJoined(
          sheet,
          sheet.groups!.find((x) => x.id === grp)!,
        ).find((p) => p.point.name === point)!.at,
      );
    const shifter = sheet.groups!.find((x) => x.block?.def === "i2c-level-shifter")!.id;
    expect(netOf(group, "SDA")).toBe(netOf(shifter, "SDA 3V3"));
    expect(netOf(group, "SCL")).toBe(netOf(shifter, "SCL 3V3"));
    const onHost = (net: string | undefined) => nl.nets.find((n) => n.name === net)!.pins.some((p) => p.part === hostId);
    expect(onHost(netOf(shifter, "SDA 5V"))).toBe(true);
    expect(onHost(netOf(group, "SDA"))).toBe(false);
  });

  it("on a HAT, asks for the ID memory and keeps everything else off the ID pins", () => {
    const bare = made(PI_HAT);
    expect(standardChecks(bare).map((f) => [f.rule, f.key])).toEqual([["standard-advice", "id"]]);
    expect(texts(bare)[0]).toMatch(/^This is a Pi add-on, not a HAT/);
    const withId = add(bare, "hat-id-memory").d;
    expect(texts(withId)).toEqual([]);
    const { raw, group } = add(withId, "button-led", 120);
    const d = force(raw, group, "LED", "ID_SD/GPIO0");
    expect(texts(d).join(" ")).toMatch(/^ID_SD\/GPIO0 is joined to /);
  });

  it("on a HAT, finds a supply feeding the Pi's 5 V pins with no protection, and is happy once the protection block is between", () => {
    const base = add(made(PI_HAT), "hat-id-memory").d;
    const boost = add(base, "boost-5v", 120);
    const fed = force(boost.raw, boost.group, "5V", "5V");
    expect(texts(fed).join(" ")).toMatch(/powers the Raspberry Pi through its 5 V pins with no protection\. Without protection, power can flow back/);
    // The fix puts the protection block between them.
    const g = groupChecks(checkBoard(fed)).find((x) => x.rule === "standard")!;
    expect(g.fix).toBe("add-guard");
    const fixed = fixGroup(fed, g, { block: buildBlock(spec("hat-back-power"), lookup) }) as ElectronicsDesign;
    expect(texts(fixed)).toEqual([]);
    expect(fixed.sheets[0]!.groups!.map((x) => x.block?.def)).toContain("hat-back-power");
    const guard = add(base, "hat-back-power", 120);
    const safe = force(guard.raw, guard.group, "5V PI", "5V");
    expect(texts(safe)).toEqual([]);
  });

  it("finds a 5 V signal on a Pi pin", () => {
    const base = add(made(PI_HAT), "hat-id-memory").d;
    const placed = placeBlock(
      base,
      "sh1",
      buildBlock({ ...spec("button-led"), points: spec("button-led").points.map((p) => (p.name === "BTN" ? { ...p, volts: "5 V" } : p)) }, lookup),
      [120, 120],
    );
    const d = force(placed.design, placed.group!, "BTN", "GPIO17");
    expect(texts(d).join(" ")).toMatch(/BTN puts out 5 V and GPIO17 takes 3\.3 V at most\. It can damage the Raspberry Pi\./);
  });
});
