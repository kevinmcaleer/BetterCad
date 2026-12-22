import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { emptyDesign, netlist, type LibraryPack } from "@bettercad/electronics";
import { check } from "@bettercad/electronics/erc";
import { BRAINS, BRAIN_PINS, KINDS, STARTERS, asAnswers, blocker, buildCircuit, cautions, pinsFor, planOf, tidy, type Answers, type Want } from "./recipe";

const pack = JSON.parse(readFileSync(join(__dirname, "../../../packages/electronics/library/starter.json"), "utf8")) as LibraryPack;
const found = (a: Answers) => {
  const built = buildCircuit(emptyDesign(), a, pack);
  return { built, found: check(built.design).filter((r) => r.waived === undefined) };
};

const ans = (power: Answers["power"], ...parts: Want[]): Answers => ({ brain: "pico", power, parts });
const want = (kind: Want["kind"], qty: number): Want => ({ kind, qty });
/** The module's signal pins that are on a net. */
const pinsUsed = (d: ReturnType<typeof found>["built"]["design"]) => {
  const nl = netlist(d);
  const mcu = d.parts[0]!;
  return d.defs[mcu.def]!.symbol.pins.filter((p) => /^GPIO/.test(p.name) && nl.of.get(`${mcu.id}:${p.number}`)).length;
};

describe("the guided path's circuit", () => {
  it("lists the brain first, then the supply, then a circuit for each row of the list", () => {
    const plan = planOf({ brain: "pico-w", power: "lipo", parts: [want("qwiic", 1), want("servo", 4), want("motor", 2)] });
    expect(plan.map((p) => p.id)).toEqual([
      "pico-w",
      "usb-c-power",
      "lipo-charger",
      "lipo-protect",
      "boost-5v",
      "drv8833",
      "motor-terminals",
      "servo-headers",
      "qwiic",
    ]);
    expect(planOf(ans("usb", want("servo", 1))).map((p) => p.id)).toEqual(["pico", "servo-headers"]);
    // Three motors take two drivers, six line sensors three pairs of headers.
    expect(planOf(ans("usb", want("motor", 3), want("line", 6))).map((p) => p.id)).toEqual([
      "pico",
      "drv8833",
      "motor-terminals",
      "drv8833",
      "motor-terminals",
      "line-sensors",
      "line-sensors",
      "line-sensors",
    ]);
  });

  it("builds one and the most of every kind on every supply, with every signal on a pin and no error in the rules check", () => {
    for (const power of ["usb", "lipo", "aa"] as const)
      for (const k of KINDS)
        for (const qty of new Set([1, k.max])) {
          const a = ans(power, want(k.kind, qty));
          const { built, found: lines } = found(a);
          const what = JSON.stringify(a);
          expect(built.left, what).toEqual([]);
          expect(pinsUsed(built.design), what).toBe(pinsFor(a));
          expect(
            lines.filter((r) => r.level === "error").map((r) => r.text),
            what,
          ).toEqual([]);
          // The only warnings are true ones about current: servos and motors can ask for more than a supply gives.
          const warnings = lines.filter((r) => r.level === "warning").map((r) => r.text);
          expect(
            warnings.every((t) => /gives about [\d.]+ m?A/.test(t)),
            `${what} ${warnings.join(" | ")}`,
          ).toBe(true);
        }
  }, 240_000);

  it("builds each starter and a full list, with every signal on a pin", () => {
    const lists = [
      ...STARTERS.map((s) => s.parts),
      KINDS.map((k) => want(k.kind, k.per)),
      [want("motor", 4), want("line", 4), want("distance", 2), want("buzzer", 1)],
    ];
    for (const parts of lists)
      for (const power of ["usb", "lipo", "aa"] as const) {
        const a = ans(power, ...parts);
        const { built, found: lines } = found(a);
        const what = JSON.stringify(a);
        expect(built.left, what).toEqual([]);
        expect(pinsUsed(built.design), what).toBe(pinsFor(a));
        expect(
          lines.filter((r) => r.level === "error").map((r) => r.text),
          what,
        ).toEqual([]);
      }
  }, 240_000);

  it("gives each motor driver its own terminals", () => {
    const { built } = found(ans("usb", want("motor", 4)));
    const nl = netlist(built.design);
    for (const n of [1, 2]) {
      expect(nl.nets.find((x) => x.names.includes(`MD${n}.AOUT1`))?.names).toContain(`MT${n}.A1`);
      expect(nl.nets.find((x) => x.names.includes(`MD${n}.BOUT2`))?.names).toContain(`MT${n}.B2`);
    }
    // Both drivers run from the same supply.
    expect(nl.nets.find((x) => x.names.includes("MD1.VM"))?.names).toContain("MD2.VM");
  });

  it("keeps the list whole: one row a kind, whole amounts, never more than a kind allows", () => {
    expect(tidy([want("motor", 9), want("servo", 0), want("motor", 1), want("buzzer", 2.4), { kind: "laser" as Want["kind"], qty: 1 }])).toEqual([
      want("motor", 4),
      want("buzzer", 1),
    ]);
    // Answers kept from the card's earlier shape start again from the first list.
    expect(asAnswers({ brain: "pico-2", motors: true } as never)).toEqual({ brain: "pico-2", power: "usb", parts: [want("motor", 2)] });
  });

  it("counts the pins a list takes, and stops a list the brain has no pins for", () => {
    expect(pinsFor(ans("usb", want("motor", 2), want("distance", 1)))).toBe(6);
    expect(pinsFor(ans("usb", want("motor", 3)))).toBe(8);
    expect(blocker(ans("usb"))).toBe("Add at least one thing for the board to do.");
    expect(blocker(ans("usb", want("motor", 2)))).toBeNull();
    const most = ans("usb", ...KINDS.map((k) => want(k.kind, k.max)));
    expect(pinsFor(most)).toBeGreaterThan(BRAIN_PINS);
    expect(blocker(most)).toBe(`That needs ${pinsFor(most)} pins and a Pico has 26. Take something off the list.`);
  });

  it("says what a list costs before it is built", () => {
    expect(cautions(ans("usb", want("motor", 2)))).toEqual([]);
    expect(cautions(ans("usb", want("servo", 4)))).toEqual(["USB power runs one or two small servos. Pick the LiPo battery for more."]);
    expect(cautions(ans("aa", want("servo", 4), want("distance", 1)))).toEqual([
      "Three AA batteries give about 4.5 V. Servos and the distance sensor want 5 V, so pick the LiPo battery for them.",
    ]);
    expect(cautions(ans("aa", want("line", 2), want("buzzer", 1)))).toEqual([]);
    expect(cautions(ans("usb", want("motor", 3)))).toEqual(["DC motors come in twos, so the board has room for 4."]);
  });

  it("runs a pack of AA cells through reverse protection to the module and the motors", () => {
    const { built } = found(ans("aa", want("motor", 2), want("line", 2), want("buzzer", 1)));
    const nl = netlist(built.design);
    const mcu = built.design.parts[0]!;
    const vsys = nl.nets.find((n) => n.pins.some((p) => p.part === mcu.id && p.pin === "39"));
    expect(vsys?.names).toEqual(expect.arrayContaining(["RP1.OUT", "MD1.VM"]));
    expect(nl.nets.find((n) => n.names.includes("PK1.BAT"))?.names).toContain("RP1.IN");
    // The sensors and the buzzer run from the module's 3.3 V.
    const three = nl.nets.find((n) => n.pins.some((p) => p.part === mcu.id && p.pin === "36"));
    expect(three?.names).toEqual(expect.arrayContaining(["LS1.3V3", "BZ1.3V3"]));
  });

  it("builds on each kind of Pico", () => {
    for (const [brain] of BRAINS) {
      const { built, found: lines } = found({ brain, power: "usb", parts: [want("motor", 2), want("qwiic", 1)] });
      expect(built.left, brain).toEqual([]);
      expect(
        lines.filter((r) => r.level === "error"),
        brain,
      ).toEqual([]);
    }
  });

  it("joins the supply chain end to end on a battery", () => {
    const { built } = found(ans("lipo", want("motor", 2)));
    const d = built.design;
    const nl = netlist(d);
    const ref = (id: string) => d.parts.find((p) => p.id === id)?.ref;
    const mcu = d.parts[0]!;
    const vsys = nl.nets.find((n) => n.pins.some((p) => p.part === mcu.id && p.pin === "39"));
    // The boost's 5 V runs the module; the cell, not the 5 V, runs the motors.
    expect(vsys?.names).toContain("BOOST1.5V");
    const cell = nl.nets.find((n) => n.names.includes("MD1.VM"));
    expect(cell?.names).toContain("BOOST1.VIN");
    expect(cell?.pins.some((p) => /^J/.test(ref(p.part) ?? ""))).toBe(true);
    expect(cell).not.toBe(vsys);
  });
});
