import type { ElectronicsDesign } from "./model";
import { netAt, netlist, type Netlist } from "./nets";
import { pointsJoined, voltRange } from "./points";
import { moduleOf } from "./standards/modules";

/**
 * A microcontroller board fed the wrong way (#1095), in plain words: a supply outside the range its input pin takes,
 * and a piece fed from its USB power pin on a board that runs from the input pin, where that pin has no power (or on
 * a board whose USB power pin is off until pads are soldered). Only
 * for boards whose pin table states how they are fed, from their own pages.
 */
export function modulePower(d: ElectronicsDesign, nl: Netlist = netlist(d)): string[] {
  const out: string[] = [];
  // The supplies on each net: what a piece's power-out point says it gives.
  const gives = new Map<string, { name: string; volts: string }[]>();
  // The pieces that take power from each net.
  const takes = new Map<string, string[]>();
  for (const sheet of d.sheets)
    for (const g of sheet.groups ?? [])
      for (const { point, at } of pointsJoined(sheet, g)) {
        const net = netAt(nl, sheet.id, at);
        if (!net) continue;
        if (point.kind === "power-out" && point.volts) gives.set(net, [...(gives.get(net) ?? []), { name: g.name, volts: point.volts }]);
        if (point.kind === "power-in") takes.set(net, [...new Set([...(takes.get(net) ?? []), g.name])]);
      }
  for (const part of d.parts) {
    const power = moduleOf(d.defs[part.def]?.name)?.power;
    if (!power) continue;
    const netOf = (pin: string) => nl.nets.find((n) => n.pins.some((x) => x.part === part.id && x.name.split("/")[0] === pin));
    const vin = power.vin && netOf(power.vin.pin);
    const fed = !!vin && (vin.pins.length > 1 || (gives.get(vin.name)?.length ?? 0) > 0);
    for (const s of (vin && gives.get(vin.name)) || []) {
      const r = voltRange(s.volts);
      if (!r || !power.vin) continue;
      if (r[1] < power.vin.min) out.push(`${s.name} gives ${s.volts}, and ${part.ref}'s ${power.vin.pin} pin needs at least ${power.vin.min} V.`);
      else if (r[0] > power.vin.max) out.push(`${s.name} gives ${s.volts}, and ${part.ref}'s ${power.vin.pin} pin takes ${power.vin.max} V at most.`);
    }
    const usb = power.usbOnly && netOf(power.usbOnly);
    const users = usb ? (takes.get(usb.name) ?? []) : [];
    if (power.usbNeedsPads && users.length)
      out.push(
        `${users.join(", ")} ${users.length === 1 ? "is" : "are"} fed from ${part.ref}'s ${power.usbOnly} pin, which is off until its pads under the board are soldered, and then has power only from USB.`,
      );
    else if (fed && users.length)
      out.push(
        `${users.join(", ")} ${users.length === 1 ? "is" : "are"} fed from ${part.ref}'s ${power.usbOnly} pin, which has no power while the board runs from its ${power.vin!.pin} pin.`,
      );
  }
  return out;
}
