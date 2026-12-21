/**
 * Adds the pull-up resistors an I2C line is missing (#940): a 4.7 kΩ resistor in a free spot on the line's sheet,
 * one end on the line and the other on the 3.3 V supply. Each join is checked against the nets before it is kept,
 * so a fix never shorts two nets or leaves the resistor on a net of its own.
 */
import { addLabel, freeSpotOnSheet, placePart, removeParts } from "./edit";
import { BASICS } from "./basics";
import { joinPoint, netAt } from "./connect";
import type { ComponentDef, ElectronicsDesign, Id, P2 } from "./model";
import { netlist, pinKey, placedPins, type Net, type NetPin, type Netlist } from "./nets";
import { voltsOf } from "./points";

export const PULL_UP = "4.7 kΩ";
export const NO_SUPPLY = "I found no 3.3 V supply to pull the line up to. Add a 3.3 V regulator block or a module with a 3V3 pin, then try again.";

/** A net named for 3.3 V by a power symbol or a plain label, not a block's own "TAG.3V3", which may be an input. */
const is33 = (name: string): boolean => /^\+?3V3$|^\+?3\.3 ?V$/i.test(name);

/** Where 3.3 V is: a pin on it, its net if it is on one, and the name to give it where it has none. */
export interface Supply {
  anchor: Pick<NetPin, "part" | "pin" | "sheet" | "at">;
  net?: Net;
  /** A label to put on the anchor and on what joins it, when the net has no name to join by. */
  label?: string;
}

export function supply33(d: ElectronicsDesign, nl: Netlist): Supply | null {
  const out = placedPins(d).find((p) => !p.power && !p.hidden && p.type === "power_out" && voltsOf(p.name) === 3.3);
  if (out) {
    const net = nl.nets.find((n) => n.name === nl.of.get(pinKey(out.part, out.pin)));
    return { anchor: out, label: "3V3", ...(net ? { net } : {}) };
  }
  // A regulator block's 3.3 V output: the net its point is on.
  for (const sheet of d.sheets)
    for (const g of sheet.groups ?? [])
      for (const p of g.block?.points ?? []) {
        if (p.kind !== "power-out" || (voltsOf(p.volts) ?? voltsOf(p.name)) !== 3.3) continue;
        const l = sheet.labels.find((x) => x.id === p.label);
        const net = l && nl.nets.find((n) => n.name === netAt(nl, sheet.id, [l.x, l.y]));
        if (net?.pins[0]) return { anchor: net.pins[0], net };
      }
  const named = nl.nets.find((n) => n.named && n.names.some(is33) && n.pins.length);
  return named ? { anchor: named.pins[0]!, net: named } : null;
}

/** A resistor already in the design, for when the library is not at hand. */
export function resistorIn(d: ElectronicsDesign): ComponentDef | undefined {
  return Object.values(d.defs).find((def) => def.prefix === "R" && def.symbol.pins.length === 2 && !def.symbol.power);
}

/** True when the nets of `after` hold the pins of `before` in the same sets: nothing joined that was apart. */
function sameNets(before: Netlist, after: Netlist): boolean {
  const to = new Map<string, string>();
  const from = new Map<string, string>();
  for (const n of before.nets)
    for (const p of n.pins) {
      const now = after.of.get(pinKey(p.part, p.pin));
      if (!now) return false;
      if ((to.get(n.name) ?? now) !== now || (from.get(now) ?? n.name) !== n.name) return false;
      to.set(n.name, now);
      from.set(now, n.name);
    }
  return true;
}

/** Joins a pin's end to a supply or a line: by the net's name where it has one, else by a wire to its nearest pin on the sheet. */
function joinTo(d: ElectronicsDesign, sheet: Id, part: Id, pin: string, at: P2, to: Supply, before: Netlist): ElectronicsDesign | null {
  const good = (next: ElectronicsDesign): boolean => {
    if (next === d) return false;
    const nl = netlist(next);
    const mine = nl.of.get(pinKey(part, pin));
    return !!mine && mine === nl.of.get(pinKey(to.anchor.part, to.anchor.pin)) && sameNets(before, nl);
  };
  if (to.net?.named) {
    const named = addLabel(d, sheet, to.net.name, at[0], at[1]);
    if (good(named)) return named;
  } else if (to.label) {
    // Nothing names it yet: the same label on the pin and on this end joins them without a wire across the sheet.
    const named = addLabel(addLabel(d, to.anchor.sheet, to.label, to.anchor.at[0], to.anchor.at[1]), sheet, to.label, at[0], at[1]);
    if (good(named)) return named;
  }
  const near = (to.net?.pins ?? [to.anchor])
    .filter((p) => p.sheet === sheet)
    .sort((a, b) => Math.hypot(a.at[0] - at[0], a.at[1] - at[1]) - Math.hypot(b.at[0] - at[0], b.at[1] - at[1]))
    .slice(0, 3);
  for (const p of near) {
    const wired = joinPoint(d, sheet, at, p.at);
    if (good(wired)) return wired;
  }
  return null;
}

/**
 * Adds a pull-up to each line, by its net's name. Gives the new design and the lines it could not do, or words
 * when it could do none.
 */
export function addPullUps(d: ElectronicsDesign, lines: string[], given?: ComponentDef): ElectronicsDesign | string {
  // The library's resistor where it was at hand, else one already on the sheet, else the plain built-in one.
  const resistor = given ?? resistorIn(d) ?? BASICS.resistor!();
  let next = d;
  let done = 0;
  for (const name of lines) {
    const nl = netlist(next);
    const supply = supply33(next, nl);
    if (!supply) return done ? next : NO_SUPPLY;
    const line = nl.nets.find((n) => n.name === name);
    const sheet = next.sheets.find((s) => s.id === line?.pins[0]?.sheet);
    if (!line?.pins[0] || !sheet || line.name === supply.net?.name) continue;
    const placed = placePart(next, sheet.id, resistor, freeSpotOnSheet(next, sheet, resistor), { value: PULL_UP });
    const ends = placedPins(placed.design).filter((p) => p.part === placed.part.id);
    const [a, b] = ends;
    if (!a || !b) continue;
    // With the resistor down and on nothing, the nets are as they were plus none: each join is held to that.
    const first = joinTo(placed.design, sheet.id, a.part, a.pin, a.at, { anchor: line.pins[0], net: line }, nl);
    const both = first && joinTo(first, sheet.id, b.part, b.pin, b.at, supply, netlist(first));
    if (both) {
      next = both;
      done += 1;
    } else next = removeParts(placed.design, [placed.part.id]);
  }
  return done ? next : "I could not join a resistor to the line cleanly. Add a 4.7 kΩ resistor from it to 3.3 V by hand.";
}
