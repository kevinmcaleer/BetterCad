import { describe, expect, it } from "vitest";
import { buildBlock, placeBlock } from "../blocks";
import { lookup } from "../blocks.test";
import { joinAll } from "../connect";
import { STARTER_BLOCKS } from "../library/blocks";
import { emptyDesign, type ElectronicsDesign } from "../model";
import { netlist } from "../nets";
import { applyStandard, PI_HAT, UNO_SHIELD, type BoardStandard } from "./index";

const spec = (id: string) => STARTER_BLOCKS.find((b) => b.id === id)!;
/** A board built to a standard, with blocks beside its connector, each joined in turn. */
function on(std: BoardStandard, ...ids: string[]) {
  let d: ElectronicsDesign = applyStandard(emptyDesign(), std, lookup)!.design;
  const host = d.board!.standard!.host!;
  const ref = d.parts.find((p) => p.id === host)!.ref;
  const runs = ids.map((id, i) => {
    const placed = placeBlock(d, "sh1", buildBlock(spec(id), lookup), [120, i * 90]);
    const q = joinAll(placed.design, "sh1", placed.group!);
    d = q.design;
    return { joined: q.joined, left: Object.fromEntries(q.left.map((l) => [l.name, l.why])) };
  });
  /** The host pin's name a point of a block landed on. */
  const pinOf = (net: string) => {
    const pins =
      netlist(d)
        .nets.find((n) => n.names.includes(net))
        ?.pins.filter((p) => p.part === host) ?? [];
    return pins.map((p) => d.defs[d.parts.find((x) => x.id === host)!.def]!.symbol.pins.find((y) => y.number === p.pin)!.name);
  };
  return { d, ref, runs, pinOf };
}

describe("Join it for me on an Arduino Uno shield (#958)", () => {
  it("gives a motor driver's PWM inputs the Uno's PWM pins and its on switch a plain pin", () => {
    const { runs, pinOf } = on(UNO_SHIELD, "drv8833");
    const pwm = ["MD1.AIN1", "MD1.AIN2", "MD1.BIN1", "MD1.BIN2"].flatMap(pinOf);
    expect(pwm).toHaveLength(4);
    for (const name of pwm) expect(["D3", "D5", "D6", "D9", "D10", "D11"]).toContain(name);
    expect(new Set(pwm).size).toBe(4);
    // SLEEP only needs on and off, so it leaves PWM, analogue and bus pins free.
    expect(["D2", "D4", "D7", "D8", "D12", "D13"]).toContain(pinOf("MD1.SLEEP")[0]);
    expect(runs[0]!.left.VM).toMatch(/choose which supply/);
  });

  it("keeps a motor driver off D9 and D10 once servos are on the board", () => {
    const { pinOf } = on(UNO_SHIELD, "servo-headers", "drv8833");
    const pwm = ["MD1.AIN1", "MD1.AIN2", "MD1.BIN1", "MD1.BIN2"].flatMap(pinOf);
    expect(pwm.sort()).toEqual(["D11", "D3", "D5", "D6"]);
  });

  it("never uses D0 and D1, and says why a serial header is left", () => {
    const { runs, d, ref } = on(UNO_SHIELD, "uart-header", "tb6612fng");
    expect(runs[0]!.left.TX).toMatch(/best left alone\. Used by USB when you upload a sketch\./);
    const nl = netlist(d);
    const host = d.board!.standard!.host!;
    expect(nl.of.get(`${host}:15`)).toBeUndefined();
    expect(nl.of.get(`${host}:16`)).toBeUndefined();
    expect(runs[1]!.joined.join()).not.toMatch(new RegExp(`${ref} D[01]\\b`));
  });

  it("puts an analogue signal on A0 to A3 and takes 5 V from the Uno's 5 V pin", () => {
    const { pinOf, runs } = on(UNO_SHIELD, "battery-monitor", "i2c-level-shifter");
    expect(["A0", "A1", "A2", "A3"]).toContain(pinOf("BM1.ADC")[0]);
    expect(runs[1]!.joined).toEqual(expect.arrayContaining([expect.stringMatching(/^5V to \w+ \+5V$/), expect.stringMatching(/^3V3 to \w+ 3V3$/)]));
    // The shifter's 5 V side is the one that meets the Uno's I2C pins.
    expect(runs[1]!.joined).toEqual(
      expect.arrayContaining([expect.stringMatching(/^SDA 5V to \w+ SDA\/A4$/), expect.stringMatching(/^SCL 5V to \w+ SCL\/A5$/)]),
    );
  });

  it("will not wire a 3.3 V Qwiic socket straight to the Uno's 5 V I2C pins", () => {
    const { runs } = on(UNO_SHIELD, "qwiic");
    expect(runs[0]!.left.SDA).toBe("The Arduino Uno's I2C pins work at 5 V and this block runs on 3.3 V. Put the I2C level shifter block between them.");
    expect(runs[0]!.left.SCL).toBeDefined();
    expect(runs[0]!.joined).toEqual([expect.stringMatching(/^3V3 to \w+ 3V3$/)]);
  });
});

describe("Join it for me on a Raspberry Pi HAT (#958)", () => {
  it("joins the ID memory to the two ID pins and 3.3 V, and nothing else to them", () => {
    const { pinOf, runs } = on(PI_HAT, "hat-id-memory", "tb6612fng");
    expect(pinOf("ID1.ID_SD")).toEqual(["ID_SD/GPIO0"]);
    expect(pinOf("ID1.ID_SC")).toEqual(["ID_SC/GPIO1"]);
    expect(runs[0]!.left).toEqual({});
    expect(runs[1]!.joined.join()).not.toMatch(/ID_S/);
  });

  it("puts Qwiic on GPIO 2 and 3, PWM on the hardware PWM pins, and says a Pi has no analogue pins", () => {
    const { pinOf, runs } = on(PI_HAT, "qwiic", "low-side-switch", "battery-monitor");
    expect(pinOf("QW1.SDA")).toEqual(["SDA/GPIO2"]);
    expect(pinOf("QW1.SCL")).toEqual(["SCL/GPIO3"]);
    expect(["GPIO18/PWM0", "PWM0/GPIO12", "PWM1/GPIO13", "GPIO19/MISO1"]).toContain(pinOf("SW1.IN")[0]);
    expect(runs[2]!.left.ADC).toBe("A Raspberry Pi has no analogue pins of its own. Add a chip that does that job.");
  });

  it("will not put a 5 V signal on a Pi pin", () => {
    const { runs } = on(PI_HAT, "level-shifter-8");
    const why = Object.values(runs[0]!.left).join(" ");
    expect(why).not.toMatch(/Pico/);
  });
});
