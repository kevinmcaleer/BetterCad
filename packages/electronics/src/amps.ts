/**
 * The currents a design's circuit blocks state (#945): what each net has to carry and what each supply is asked for.
 * Every figure comes from a block's own point (`BlockPoint.amps`, copied from its datasheet's words); nothing here is
 * guessed, and a net no block speaks for has no figure at all.
 */
import { trackWidth } from "./calc";
import type { ElectronicsDesign, Id, P2 } from "./model";
import { netAt, netlist, type Netlist } from "./nets";
import { pointsJoined } from "./points";

/** Heating a track is allowed, °C: the usual figure for a hobby board, and the calculator's own start. */
export const TRACK_RISE = 10;

export interface AmpsPoint {
  /** "Two DC motors (MD1)". */
  block: string;
  /** The block's name on the sheet: "Two DC motors". */
  name: string;
  point: string;
  kind: "power-in" | "power-out" | "load";
  amps: number;
  net: string;
  sheet: Id;
  at: P2;
  parts: Id[];
}

/** Every joined block point that states a current, with the net it is on. A load's net counts joined or not. */
export function ampsPoints(d: ElectronicsDesign, nl: Netlist = netlist(d)): AmpsPoint[] {
  const out: AmpsPoint[] = [];
  for (const sheet of d.sheets)
    for (const g of sheet.groups ?? []) {
      if (!g.block) continue;
      const parts = [...new Set(sheet.symbols.filter((y) => g.members.includes(y.id)).map((y) => y.part))];
      for (const { point: p, at, joined } of pointsJoined(sheet, g)) {
        if (!p.amps || (p.kind !== "power-in" && p.kind !== "power-out" && p.kind !== "load")) continue;
        if (!joined && p.kind !== "load") continue;
        const net = netAt(nl, sheet.id, at);
        if (net) out.push({ block: `${g.name} (${g.block.tag})`, name: g.name, point: p.name, kind: p.kind, amps: p.amps, net, sheet: sheet.id, at, parts });
      }
    }
  return out;
}

export interface NetAmps {
  amps: number;
  /** Whose current it is: "A+ of Two DC motors". */
  from: string;
}

/**
 * The most each net carries: the biggest single load or draw on it, and never more than the supplies joined to it
 * give when they all say. One figure a net, so a trunk that feeds two hungry blocks is checked for the hungrier one.
 */
export function netAmps(d: ElectronicsDesign, nl: Netlist = netlist(d), points: AmpsPoint[] = ampsPoints(d, nl)): Map<string, NetAmps> {
  const out = new Map<string, NetAmps>();
  const gives = new Map<string, number>();
  for (const p of points) {
    if (p.kind === "power-out") gives.set(p.net, (gives.get(p.net) ?? 0) + p.amps);
    else if (p.amps > (out.get(p.net)?.amps ?? 0)) out.set(p.net, { amps: p.amps, from: `${p.point} of ${p.name}` });
  }
  for (const [net, a] of out) {
    const most = gives.get(net);
    if (most !== undefined && most < a.amps) out.set(net, { ...a, amps: most });
  }
  return out;
}

/** The narrowest track for a current on a board's outer copper, mm, rounded up to 0.05. */
export function widthFor(amps: number, oz = 1): number {
  return Math.ceil(trackWidth({ current: amps, rise: TRACK_RISE, oz, outer: true }) * 20 - 1e-6) / 20;
}

export interface Budget {
  net: string;
  /** What the supplies on the net give together, amps. */
  gives: number;
  /** What the blocks on it can draw together, amps. */
  asked: number;
  supplies: AmpsPoint[];
  draws: AmpsPoint[];
}

/** Supplies asked for more than they give: every net where the blocks' draws add up past what its supplies state. */
export function overBudget(d: ElectronicsDesign, nl: Netlist = netlist(d), points: AmpsPoint[] = ampsPoints(d, nl)): Budget[] {
  const nets = new Map<string, { supplies: AmpsPoint[]; draws: AmpsPoint[] }>();
  for (const p of points) {
    if (p.kind === "load") continue;
    const n = nets.get(p.net) ?? { supplies: [], draws: [] };
    (p.kind === "power-out" ? n.supplies : n.draws).push(p);
    nets.set(p.net, n);
  }
  const out: Budget[] = [];
  for (const [net, n] of nets) {
    if (!n.supplies.length || !n.draws.length) continue;
    const gives = n.supplies.reduce((s, p) => s + p.amps, 0);
    const asked = n.draws.reduce((s, p) => s + p.amps, 0);
    if (asked > gives + 1e-6) out.push({ net, gives, asked, ...n });
  }
  return out;
}

/** "800 mA" or "2.4 A". */
export const ampsText = (a: number): string => (a < 1 ? `${Math.round(a * 1000)} mA` : `${Number(a.toFixed(2))} A`);
