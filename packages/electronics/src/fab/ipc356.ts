import { boardPads } from "../board";
import type { ElectronicsDesign } from "../model";
import { byRef, netlist } from "../nets";
import { layersOf, viaLayers, viaOpen } from "../pcb/stack";

/**
 * An IPC-D-356 netlist (#936): every pad and via with the net it should be on, for a board house's bare-board test.
 * Their flying probes touch each point and check that what should join does and nothing else does, against this file
 * and not against the copper they were sent, so a mistake in the Gerbers shows.
 *
 * Written the way KiCad writes it (`P  UNITS CUST 0`: tenths of a thousandth of an inch, degrees), since that is the
 * file board houses see most. Places are the Gerbers' own, so the two line up with no offset.
 */

/** Tenths of a mil, the file's unit. */
const tm = (mm: number): number => Math.round(mm / 0.00254);
const pad = (n: number, width: number): string => String(Math.min(Math.abs(n), 10 ** width - 1)).padStart(width, "0");
const signed = (n: number): string => (n < 0 ? "-" : "+") + pad(n, 6);
const field = (s: string, width: number): string => s.slice(0, width).padEnd(width, " ");
/** The format is plain capitals, digits and a few marks; anything else becomes an underscore. */
const plain = (s: string): string => s.replace(/[^\x21-\x7e]/g, "_");

/** Net names cut to the 14 characters a record holds, kept apart where the cut would make two the same. */
export function shortNets(names: Iterable<string>): Map<string, string> {
  const out = new Map<string, string>();
  const used = new Set<string>(["N/C"]);
  for (const name of [...new Set(names)].sort()) {
    let short = plain(name).slice(0, 14);
    for (let i = 1; used.has(short); i++) short = `${plain(name).slice(0, 13 - String(i).length)}~${i}`;
    used.add(short);
    out.set(name, short);
  }
  return out;
}

interface Point {
  net: string;
  ref: string;
  pin: string;
  /** Hole diameter, mm; none for a surface pad. */
  drill?: number;
  plated?: boolean;
  /** 0 for both sides, else the copper layer counted from 1 at the top. */
  access: number;
  x: number;
  y: number;
  w: number;
  h: number;
  rot: number;
  /** Which sides the solder mask covers here: 0 none, 1 top, 2 bottom, 3 both. */
  mask: 0 | 1 | 2 | 3;
}

function record(p: Point, short: Map<string, string>): string {
  const hole = p.drill ? `D${pad(tm(p.drill), 4)}${p.plated ? "P" : "U"}` : "      ";
  const turn = ((Math.round(p.rot) % 360) + 360) % 360;
  return (
    (p.drill ? "317" : "327") +
    field(p.net ? short.get(p.net)! : "N/C", 14) +
    "   " +
    field(plain(p.ref), 6) +
    (p.pin ? "-" : " ") +
    field(plain(p.pin), 4) +
    " " +
    hole +
    `A${pad(p.access, 2)}X${signed(tm(p.x))}Y${signed(tm(p.y))}X${pad(tm(p.w), 4)}Y${pad(tm(p.h), 4)}R${pad(turn, 3)}` +
    `S${p.mask}`
  );
}

/** The board's netlist as IPC-D-356 text, or null with no board. */
export function ipc356(d: ElectronicsDesign, name: string): string | null {
  const board = d.board;
  if (!board) return null;
  const nl = netlist(d);
  const layers = layersOf(board);
  const last = layers.length;
  const points: Point[] = [];
  for (const p of boardPads(d, nl)) {
    const at = p.centre ?? p.at;
    const thru = p.pad.kind !== "smd" && !!p.pad.drill;
    points.push({
      net: p.net,
      ref: p.ref,
      pin: p.pad.number,
      ...(thru ? { drill: p.pad.drill!, plated: p.pad.kind === "thru" } : {}),
      access: thru ? 0 : p.side === "top" ? 1 : last,
      x: thru ? p.at[0] : at[0],
      y: thru ? p.at[1] : at[1],
      w: p.pad.w,
      h: p.pad.shape === "circle" ? 0 : p.pad.h,
      rot: p.angle,
      mask: thru ? 0 : p.side === "top" ? 2 : 1,
    });
  }
  points.sort((a, b) => byRef(a.ref, b.ref) || byRef(a.pin, b.pin));
  for (const v of board.vias) {
    const on = viaLayers(board, v);
    const top = on[0] === layers[0];
    const bottom = on[on.length - 1] === layers[last - 1];
    // A buried via reaches neither side: there is nothing for a probe to touch.
    if (!top && !bottom) continue;
    points.push({
      net: v.net,
      ref: "VIA",
      pin: "",
      drill: v.drill,
      plated: true,
      access: top && bottom ? 0 : top ? 1 : last,
      x: v.x,
      y: v.y,
      w: v.diameter,
      h: 0,
      rot: 0,
      mask: viaOpen(board, v) ? 0 : 3,
    });
  }
  const short = shortNets(points.map((p) => p.net).filter(Boolean));
  const long = [...short].filter(([full, cut]) => full !== cut);
  return (
    [
      "C  IPC-D-356 netlist from BetterCad, for the bare-board test",
      `C  Board: ${plain(name.replace(/\s+/g, " ")).replace(/_/g, " ").trim() || "board"}`,
      "C  Units are 0.0001 inch and degrees. Places match the Gerber files.",
      ...long.map(([full, cut]) => `C  Net ${cut} is ${plain(full)}`),
      "P  JOB   " + (plain(name.replace(/\s+/g, "_")) || "board"),
      "P  CODE 00",
      "P  UNITS CUST 0",
      ...points.map((p) => record(p, short)),
      "999",
    ].join("\n") + "\n"
  );
}
