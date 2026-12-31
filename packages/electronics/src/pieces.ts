/**
 * Pieces (#1081): a design read as a set of pieces that give and get. A piece is a circuit block or a microcontroller
 * module; its lines are the block's connection points, each with what it is joined to. Nothing here changes how a
 * design is kept: the schematic is still the design, and this is another way to look at it.
 */
import { modulePower } from "./modulePower";
import { modulePin, moduleOf } from "./standards/modules";
import { ampsPoints, ampsText } from "./amps";
import { speaksOf } from "./connect";
import type { BlockSpec } from "./blocks";
import { removeFromSheet } from "./edit";
import { key } from "./geom";
import type { BlockPoint, ElectronicsDesign, Id, P2, PointKind } from "./model";
import { netAt, netlist, placedPins, type Netlist } from "./nets";
import { pointsJoined, voltRange } from "./points";

/** A get is something the piece needs from another; a give is something it offers. */
export type LineSide = "gets" | "gives";
/** Joined, open and needed, free (open and fine to leave), or a supply asked for more than it gives. */
export type LineState = "joined" | "open" | "free" | "over";

export interface PieceLine {
  /** The point's label id, or the pin's number on a module. */
  id: Id;
  name: string;
  kind: PointKind;
  /** "5 to 6 V, 4 A", or nothing when the point states neither. */
  what: string;
  /** What it is joined to, in a few words: "5 V boost", "A1 GPIO3", "GND". Empty when it is not joined. */
  to: string;
  state: LineState;
  /** Amps the point states, when it does. */
  amps?: number;
  /** Where the point is on its sheet, for joining it. */
  at?: P2;
  /** The bus the line is part of (#1082): a piece speaks a bus, it does not give or get it. */
  bus?: Bus;
}

export type Bus = "I2C" | "serial" | "SPI";
/** The bus a point is a line of, by what it speaks; none for power and single pins. */
export function busOf(p: Pick<BlockPoint, "name" | "note" | "kind" | "speaks">): Bus | undefined {
  if (p.kind === "i2c-sda" || p.kind === "i2c-scl") return "I2C";
  if (p.kind !== "signal-in" && p.kind !== "signal-out") return undefined;
  const s = speaksOf(p);
  return s?.startsWith("uart") ? "serial" : s?.startsWith("spi") ? "SPI" : undefined;
}

export interface Piece {
  /** The block's group id, or the module's part id. */
  id: Id;
  sheet: Id;
  kind: "block" | "module";
  name: string;
  /** "MD1" for a block, "A1" for a module. */
  tag: string;
  /** The block's id in the library, when it is a block. */
  def?: string;
  gets: PieceLine[];
  gives: PieceLine[];
}

const SIDE: Record<PointKind, LineSide> = {
  "power-in": "gets",
  ground: "gets",
  "i2c-sda": "gets",
  "i2c-scl": "gets",
  "signal-in": "gets",
  plain: "gets",
  "power-out": "gives",
  "signal-out": "gives",
  load: "gives",
};

/** A part with this many pins and no block round it is the board's microcontroller module. */
const MODULE_PINS = 16;
const isIo = (name: string) => /^(GP(IO)?|IO|D|A)\d+/i.test(name);

const whatOf = (p: BlockPoint): string => [p.volts, p.amps ? ampsText(p.amps) : ""].filter(Boolean).join(", ");

/** The design as pieces, in the order they were placed: modules first, since the others hang off them. */
export function piecesOf(d: ElectronicsDesign, nl: Netlist = netlist(d)): Piece[] {
  const nets = new Map(nl.nets.map((n) => [n.name, n]));
  const refOf = new Map(d.parts.map((p) => [p.id, p.ref]));
  // Every block point by net, so a line can say which piece it meets.
  const onNet = new Map<string, { group: Id; block: string; point: BlockPoint }[]>();
  const inBlock = new Map<Id, Id>();
  const blocks: { sheet: Id; group: Id; name: string; tag: string; def: string; points: ReturnType<typeof pointsJoined> }[] = [];
  for (const sheet of d.sheets)
    for (const g of sheet.groups ?? []) {
      if (!g.block) continue;
      for (const y of sheet.symbols) if (g.members.includes(y.id)) inBlock.set(y.part, g.id);
      const points = pointsJoined(sheet, g);
      blocks.push({ sheet: sheet.id, group: g.id, name: g.name, tag: g.block.tag, def: g.block.def, points });
      for (const { point, at, joined } of points) {
        const net = joined ? netAt(nl, sheet.id, at) : undefined;
        if (net) onNet.set(net, [...(onNet.get(net) ?? []), { group: g.id, block: g.name, point }]);
      }
    }
  const over = new Set(overSupplies(d, nl).map((o) => `${o.sheet}|${key(o.at[0], o.at[1])}`));

  const out: Piece[] = [];
  // Modules: big parts that sit on a sheet outside every block.
  for (const part of d.parts) {
    const def = d.defs[part.def];
    if (!def || def.symbol.power || inBlock.has(part.id) || def.symbol.pins.length < MODULE_PINS) continue;
    const sheet = d.sheets.find((s) => s.symbols.some((y) => y.part === part.id));
    if (!sheet) continue;
    const gives: PieceLine[] = [];
    for (const pin of def.symbol.pins) {
      const net = nl.of.get(`${part.id}:${pin.number}`);
      const met = net ? (onNet.get(net) ?? []) : [];
      if (!met.length) continue;
      gives.push({
        id: pin.number,
        name: pin.name || pin.number,
        kind: "plain",
        what: "",
        to: met.map((m) => `${m.block} ${m.point.name}`).join(", "),
        state: "joined",
      });
    }
    out.push({ id: part.id, sheet: sheet.id, kind: "module", name: def.name, tag: part.ref, gets: [], gives });
  }
  for (const b of blocks) {
    const piece: Piece = { id: b.group, sheet: b.sheet, kind: "block", name: b.name, tag: b.tag, def: b.def, gets: [], gives: [] };
    for (const { point: p, at, joined } of b.points) {
      const net = joined ? netAt(nl, b.sheet, at) : undefined;
      let to = "";
      if (net) {
        const others = (onNet.get(net) ?? []).filter((m) => m.group !== b.group);
        // A get says who gives; a give says who takes. Failing that, a pin outside the block, then the net's own name.
        const want: PointKind[] = SIDE[p.kind] === "gets" ? ["power-out", "signal-out"] : ["power-in", "signal-in", "load"];
        // Two pieces on one bus line, or one supply pin, are both takers: the pin they share says more than each other.
        const peer = others.find((m) => want.includes(m.point.kind));
        const pin = p.kind === "ground" ? undefined : nets.get(net)?.pins.find((x) => inBlock.get(x.part) === undefined);
        const mate = p.kind === "ground" ? undefined : others[0];
        to = peer ? peer.block : pin ? `${refOf.get(pin.part) ?? pin.ref} ${pin.name || pin.pin}` : mate ? mate.block : net;
      }
      const side = SIDE[p.kind];
      // Only a get can be owed: a give with nothing on it is spare.
      const state: LineState = over.has(`${b.sheet}|${key(at[0], at[1])}`) ? "over" : joined ? "joined" : p.required && side === "gets" ? "open" : "free";
      piece[side].push({
        id: p.label,
        name: p.name,
        kind: p.kind,
        what: whatOf(p),
        to,
        state,
        at,
        ...(p.amps ? { amps: p.amps } : {}),
        ...(busOf(p) ? { bus: busOf(p)! } : {}),
      });
    }
    out.push(piece);
  }
  return out;
}

export interface Rail {
  net: string;
  /** The pieces that feed it: "5 V boost from a LiPo". */
  from: string[];
  /** Amps the supplies state together; null when none of them says. */
  gives: number | null;
  /** Amps the pieces on it can ask for together. */
  asked: number;
  over: boolean;
}

/** Every supply net a block feeds or draws from, with what is given and what is asked (figures from the blocks only). */
export function railsOf(d: ElectronicsDesign, nl: Netlist = netlist(d)): Rail[] {
  const rails = new Map<string, { from: Set<string>; gives: number; asked: number; says: boolean }>();
  for (const p of ampsPoints(d, nl)) {
    if (p.kind === "load") continue;
    const r = rails.get(p.net) ?? { from: new Set<string>(), gives: 0, asked: 0, says: false };
    if (p.kind === "power-out") {
      r.from.add(p.name);
      r.gives += p.amps;
      r.says = true;
    } else r.asked += p.amps;
    rails.set(p.net, r);
  }
  return [...rails].map(([net, r]) => ({ net, from: [...r.from], gives: r.says ? r.gives : null, asked: r.asked, over: r.says && r.asked > r.gives + 1e-6 }));
}

/** The supply points asked for more than they give, by where they are. */
function overSupplies(d: ElectronicsDesign, nl: Netlist) {
  const points = ampsPoints(d, nl);
  const bad = new Set(
    railsOf(d, nl)
      .filter((r) => r.over)
      .map((r) => r.net),
  );
  return points.filter((p) => p.kind === "power-out" && bad.has(p.net));
}

export interface PinUse {
  /** "A1". */
  module: string;
  /** "GPIO3". */
  pin: string;
  /** "Two DC motors AIN1". */
  use: string;
}

/** Which module pin each piece took, and how many of the module's input and output pins that leaves. */
export function pinsOf(pieces: Piece[], d: ElectronicsDesign): { used: PinUse[]; total: number } {
  const used: PinUse[] = [];
  let total = 0;
  for (const m of pieces) {
    if (m.kind !== "module") continue;
    const def = d.defs[d.parts.find((p) => p.id === m.id)?.def ?? ""];
    // A module with a pin table of its own (#1086) counts the pins that table hands out; others, the pins named GPIO.
    const table = moduleOf(def?.name);
    const io = (name: string) => (table ? !!modulePin(table, name) : isIo(name));
    total += table ? table.pins.filter((p) => !p.avoid).length : (def?.symbol.pins.filter((p) => isIo(p.name)).length ?? 0);
    for (const l of m.gives) if (io(l.name)) used.push({ module: m.tag, pin: l.name, use: l.to });
  }
  return { used, total };
}

export interface Choice {
  /** "5 V boost from a LiPo", or "A1 VBUS". */
  name: string;
  at: P2;
}

export interface ToDo {
  piece: Id;
  sheet: Id;
  /** "Two DC motors needs VM joined (2.7 to 10.8 V)." */
  text: string;
  /**
   * auto: Join it for me can place it. choose: these supplies on the board suit it, so pick one. supply: nothing on
   * the board gives this, and `supplies` are blocks that would. none: no fix to offer.
   */
  fix: "auto" | "choose" | "supply" | "none";
  /** The open point, for a join. */
  at?: P2;
  choices: Choice[];
  supplies: { id: string; name: string }[];
}

const within = (r: [number, number], need: [number, number]) => r[0] >= need[0] - 0.05 && r[1] <= need[1] + 0.05;
/**
 * A module's own supply pins, by name: the volts each gives and the most to take from it. VBUS is the USB socket's
 * 5 V (500 mA, a USB 2.0 port's limit); 3V3 is the module's regulator, which the Pico's datasheet says to keep under
 * 300 mA.
 */
const pinSupply = (name: string): { volts: [number, number]; amps: number; regulator: boolean } | null =>
  /^(VBUS|VUSB|5V)$/i.test(name)
    ? { volts: [5, 5], amps: 0.5, regulator: false }
    : /^3V3(\(OUT\))?$/i.test(name)
      ? { volts: [3.3, 3.3], amps: 0.3, regulator: true }
      : null;

/** Starter blocks whose output suits a power-in point: every volt they give is one the point allows. */
export function suppliesFor(point: Pick<PieceLine, "what" | "kind" | "amps">, specs: BlockSpec[], limit = 2): { id: string; name: string }[] {
  const need = point.kind === "power-in" ? voltRange(point.what) : null;
  if (!need) return [];
  const asked = point.amps ?? 0;
  const fits = specs
    .filter((s) => s.shelf === "Power")
    .map((s) => ({ s, out: s.points.find((p) => p.kind === "power-out" && !!voltRange(p.volts) && within(voltRange(p.volts)!, need)) }))
    .filter((x) => !!x.out)
    // A source (USB, a battery) before a regulator, which needs feeding itself.
    .map((x) => ({ ...x, source: !x.s.points.some((p) => p.kind === "power-in"), gives: x.out!.amps }));
  // A battery socket's 3 to 4.2 V is a cell's own range: the piece whose output is that same range (the charger) is
  // made for it, where a regulator that happens to sit inside the range (3.3 V) is not.
  const span = need[1] - need[0] > 0.2;
  const made = span ? fits.filter((x) => Math.abs(voltRange(x.out!.volts)![0] - need[0]) < 0.06 && Math.abs(voltRange(x.out!.volts)![1] - need[1]) < 0.06) : [];
  if (made.length) return made.slice(0, limit).map((x) => ({ id: x.s.id, name: x.s.name }));
  // A piece that says how much it gives must give enough; a source that does not say (a battery pack) is kept.
  const enough = fits.filter((x) => (x.gives === undefined ? x.source : x.gives >= asked));
  // When nothing gives enough, the strongest is still the way on: Power then says by how much it falls short.
  const pick = enough.length ? enough.sort((x, y) => Number(y.source) - Number(x.source)) : fits.sort((x, y) => (y.gives ?? 0) - (x.gives ?? 0)).slice(0, 1);
  return pick.slice(0, limit).map((x) => ({ id: x.s.id, name: x.s.name }));
}

/** The supplies already on the sheet that suit a power-in line: other pieces' outputs, and a module's own supply pins. */
export function powerChoices(d: ElectronicsDesign, pieces: Piece[], piece: Piece, line: PieceLine, specs: BlockSpec[] = []): Choice[] {
  const need = line.kind === "power-in" ? voltRange(line.what) : null;
  if (!need) return [];
  const out: Choice[] = [];
  for (const p of pieces) {
    if (p.id === piece.id || p.sheet !== piece.sheet || p.kind !== "block") continue;
    for (const l of p.gives) {
      const r = l.kind === "power-out" ? voltRange(l.what) : null;
      if (r && l.at && within(r, need)) out.push({ name: p.name, at: l.at });
    }
  }
  const feeder = specs.find((x) => x.id === piece.def)?.shelf === "Power";
  const modules = new Map(pieces.filter((p) => p.kind === "module" && p.sheet === piece.sheet).map((p) => [p.id, p]));
  if (modules.size)
    for (const pin of placedPins(d)) {
      const m = modules.get(pin.part);
      const r = m ? pinSupply(pin.name) : null;
      // A module's pin is not offered for more than it can give, nor its little regulator to feed another supply.
      if (!m || !r || !within(r.volts, need) || (line.amps ?? 0) > r.amps || (r.regulator && feeder)) continue;
      if (!out.some((c) => c.name === `${m.tag} ${pin.name}`)) out.push({ name: `${m.tag} ${pin.name}`, at: pin.at });
    }
  return out;
}

/**
 * What is left before the pieces work together: needed points still open, and supplies asked for too much. An open
 * power point lists the supplies on the board that suit it; when there are none it names the blocks that would.
 */
export function toDo(d: ElectronicsDesign, pieces: Piece[], specs: BlockSpec[], nl: Netlist = netlist(d)): ToDo[] {
  const out: ToDo[] = [];
  for (const piece of pieces)
    for (const l of piece.gets) {
      if (l.state !== "open") continue;
      const text = `${piece.name} needs ${l.name} joined${l.what ? ` (${l.what})` : ""}.`;
      const base = { piece: piece.id, sheet: piece.sheet, text, ...(l.at ? { at: l.at } : {}) };
      if (l.kind !== "power-in" || !voltRange(l.what)) {
        out.push({ ...base, fix: "auto", choices: [], supplies: [] });
        continue;
      }
      const choices = powerChoices(d, pieces, piece, l, specs);
      const supplies = choices.length ? [] : suppliesFor(l, specs);
      out.push({ ...base, fix: choices.length ? "choose" : supplies.length ? "supply" : "none", choices, supplies });
    }
  for (const r of railsOf(d, nl))
    if (r.over && r.gives !== null) {
      const from = pieces.find((p) => p.name === r.from[0]);
      const many = r.from.length > 1;
      out.push({
        piece: from?.id ?? "",
        sheet: from?.sheet ?? "",
        text: `${r.from.join(" and ")} ${many ? "give" : "gives"} ${ampsText(r.gives)} and ${many ? "are" : "is"} asked for up to ${ampsText(r.asked)}.`,
        fix: "none",
        choices: [],
        supplies: [],
      });
    }
  // The microcontroller board fed in a way its own pages rule out.
  for (const text of modulePower(d, nl)) out.push({ piece: "", sheet: "", text, fix: "none", choices: [], supplies: [] });
  return out;
}

/**
 * Takes a block off its sheet, with the wires that only went to it: a wire end left in mid air by the removal is
 * taken back to the first place it still joins something.
 */
export function removePiece(d: ElectronicsDesign, sheetId: Id, groupId: Id): ElectronicsDesign {
  const g = d.sheets.find((s) => s.id === sheetId)?.groups?.find((x) => x.id === groupId);
  if (!g) return d;
  const ends = (x: ElectronicsDesign) =>
    new Set(netlist(x).nets.flatMap((n) => n.openEnds.filter((e) => e.sheet === sheetId).map((e) => key(e.at[0], e.at[1]))));
  const before = ends(d);
  let next = removeFromSheet(d, sheetId, g.members);
  for (let i = 0; i < 200; i += 1) {
    const loose = [...ends(next)].filter((k) => !before.has(k));
    if (!loose.length) break;
    const hang = new Set(loose);
    const sheet = next.sheets.find((s) => s.id === sheetId)!;
    const gone = sheet.wires.filter((w) => hang.has(key(w.a[0], w.a[1])) || hang.has(key(w.b[0], w.b[1]))).map((w) => w.id);
    if (!gone.length) break;
    next = removeFromSheet(next, sheetId, gone);
  }
  return next;
}
