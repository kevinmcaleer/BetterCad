/**
 * Fixes for what the standard checks find (#959): a signal moved to a host pin that can do its job, and the block a
 * standard asks for added and joined. Kept apart from the checks, which also run in workers.
 */
import { placeBlock, type BuiltBlock } from "../blocks";
import { joinAll, joinPoint, signalJob } from "../connect";
import type { ElectronicsDesign, Id, P2, Sheet } from "../model";
import { netAt, netlist, placedPins } from "../nets";
import { pointsJoined, voltRange, voltsOf } from "../points";
import { standardChecks } from "./checks";
import { standardOf } from "./index";
import type { PinJob } from "./types";

const same = (a: P2, b: P2) => Math.abs(a[0] - b[0]) < 1e-6 && Math.abs(a[1] - b[1]) < 1e-6;

/**
 * Takes away the wires that join a block's point to the host's pins, when that run of wire joins nothing else: no
 * other part's pin, label or junction. Null when the run is shared, which is for a person to untangle.
 */
function unjoin(d: ElectronicsDesign, sheet: Sheet, at: P2, hostId: Id): ElectronicsDesign | null {
  const run = new Set<Id>();
  const seen: P2[] = [at];
  for (let i = 0; i < seen.length; i += 1)
    for (const w of sheet.wires) {
      if (run.has(w.id) || !(same(w.a, seen[i]!) || same(w.b, seen[i]!))) continue;
      run.add(w.id);
      for (const e of [w.a, w.b]) if (!seen.some((x) => same(x, e))) seen.push(e);
    }
  if (!run.size) return null;
  const on = (x: P2) => seen.some((e) => same(e, x));
  const strangers =
    placedPins(d).some((p) => p.sheet === sheet.id && p.part !== hostId && on(p.at)) ||
    sheet.labels.some((l) => on([l.x, l.y]) && !same([l.x, l.y], at)) ||
    sheet.junctions.some((j) => on([j.x, j.y]));
  if (strangers) return null;
  return { ...d, sheets: d.sheets.map((x) => (x.id === sheet.id ? { ...x, wires: x.wires.filter((w) => !run.has(w.id)) } : x)) };
}

/**
 * Moves each signal that sits on a host pin that cannot do its job to a free pin that can (#959). `keys` are the
 * findings' keys, "job:<block>:<point>". Gives the new design, or words for why nothing could be moved.
 */
export function rehomeSignals(d: ElectronicsDesign, keys: string[]): ElectronicsDesign | string {
  let next = d;
  let moved = 0;
  let why = "";
  for (const key of keys) {
    const [, groupId, name] = /^job:([^:]+):(.+)$/.exec(key) ?? [];
    const now = standardChecks(next).find((f) => f.key === key);
    const std = standardOf(next.board);
    const hostId = next.board?.standard?.host;
    const sheet = next.sheets.find((x) => x.groups?.some((g) => g.id === groupId));
    const group = sheet?.groups?.find((g) => g.id === groupId);
    const point = group?.block?.points.find((x) => x.name === name);
    if (!now || !std || !hostId || !sheet || !group || !point) continue;
    const label = sheet.labels.find((l) => l.id === point.label);
    if (!label) continue;
    const at: P2 = [label.x, label.y];
    const bus = point.kind === "i2c-sda" || point.kind === "i2c-scl";
    const job: PinJob = bus ? (point.kind as PinJob) : signalJob(point);
    const servos = next.sheets.some((x) => x.groups?.some((g) => /servo/i.test(g.block?.def ?? "")));
    const nl = netlist(next);
    const used = (pin: string) => {
      const net = nl.of.get(`${hostId}:${pin}`);
      return !!net && (nl.nets.find((n) => n.name === net)?.pins ?? []).some((x) => x.part !== hostId);
    };
    const to = std.pins.find((x) => !x.avoid && !x.only && x.jobs.includes(job) && !used(x.pin) && !(job === "pwm" && servos && x.loses));
    if (!to) {
      why ||= `No pin that can do it is free for ${group.name}'s ${name}. Free one first.`;
      continue;
    }
    const open = unjoin(next, sheet, at, hostId);
    if (!open) {
      why ||= `${group.name}'s ${name} shares its wire with something else, so move that one by hand.`;
      continue;
    }
    const pin = placedPins(open).find((x) => x.part === hostId && x.pin === to.pin);
    const joined = pin ? joinPoint(open, sheet.id, at, pin.at) : open;
    if (joined === open) {
      why ||= `There was no clear way to wire ${group.name}'s ${name} to ${to.name}. Move it by hand.`;
      continue;
    }
    next = joined;
    moved += 1;
  }
  return moved ? next : why || "Nothing here can be moved for you.";
}

/**
 * Adds the block the standard asks for to name the board to its host (the HAT ID memory) and joins it (#959).
 * `built` is that block, made from the library: `idBlockOf` says which one.
 */
export function addIdBlock(d: ElectronicsDesign, built: BuiltBlock | undefined): ElectronicsDesign | string {
  const sheet = d.sheets[0];
  if (!idBlockOf(d) || !sheet) return "This board's standard asks for no block of its own.";
  if (!built) return "The parts library did not load, so the block cannot be added. Check your connection and try again.";
  const at = spotBelow(d, sheet, built);
  const placed = placeBlock(d, sheet.id, built, at);
  if (!placed.group) return "The block could not be placed.";
  return joinAll(placed.design, sheet.id, placed.group).design;
}

/** The id of the block this board's standard asks for, such as the HAT ID memory. */
export const idBlockOf = (d: ElectronicsDesign): string | undefined => standardOf(d.board)?.blocks?.id?.block;

/** A place for a new block below everything on the sheet, so it lands on nothing. */
function spotBelow(d: ElectronicsDesign, sheet: Sheet, built: BuiltBlock): P2 {
  const ys = [...placedPins(d).map((p) => p.at[1]), ...sheet.labels.map((l) => l.y), ...sheet.wires.flatMap((w) => [w.a[1], w.b[1]])];
  const xs = placedPins(d).map((p) => p.at[0]);
  const G = 2.54;
  return [
    Math.round((xs.length ? Math.min(...xs) : 0) / G) * G - built.box.x1,
    Math.round(((ys.length ? Math.min(...ys) : 0) - 20 * G) / G) * G - built.box.y2,
  ];
}

const NO_LIBRARY = "The parts library did not load, so the block cannot be added. Check your connection and try again.";
/** Where a block's point is on its sheet. */
const pointAt = (d: ElectronicsDesign, groupId: Id, name: string): P2 | undefined => {
  for (const sheet of d.sheets) {
    const g = sheet.groups?.find((x) => x.id === groupId);
    const at = g && pointsJoined(sheet, g).find((p) => p.point.name === name)?.at;
    if (at) return at;
  }
  return undefined;
};

/**
 * Puts the I2C level shifter between a block and a host that work at different voltages (#959): the block's two bus
 * wires come off the host, the shifter is placed and joined to the host on the host's side, and the block is joined
 * to the shifter's other side. `keys` are the findings' keys, "volts:<block>".
 */
export function addShifter(d: ElectronicsDesign, keys: string[], built: BuiltBlock | undefined): ElectronicsDesign | string {
  const std = standardOf(d.board);
  const hostId = d.board?.standard?.host;
  if (!std || !hostId) return "This board plugs into nothing.";
  if (!built) return NO_LIBRARY;
  let next = d;
  let done = 0;
  let why = "";
  for (const key of keys) {
    const groupId = /^volts:(.+)$/.exec(key)?.[1];
    const sheet = next.sheets.find((x) => x.groups?.some((g) => g.id === groupId));
    const group = sheet?.groups?.find((g) => g.id === groupId);
    if (!sheet || !group?.block) continue;
    const bus = pointsJoined(sheet, group).filter((p) => p.joined && (p.point.kind === "i2c-sda" || p.point.kind === "i2c-scl"));
    let open: ElectronicsDesign | null = next;
    for (const p of bus)
      open =
        open &&
        unjoin(
          open,
          open.sheets.find((x) => x.id === sheet.id)!,
          p.at,
          hostId,
        );
    if (!open) {
      why ||= `${group.name}'s bus wires are shared with something else, so add the level shifter by hand.`;
      continue;
    }
    const block = built;
    const placed = placeBlock(open, sheet.id, block, spotBelow(open, sheet, block));
    if (!placed.group) continue;
    // The shifter's own supplies and its host side.
    let made = joinAll(placed.design, sheet.id, placed.group).design;
    const feed = group.block.points.flatMap((p) => (p.kind === "power-in" && voltRange(p.volts) ? [voltRange(p.volts)!] : []))[0];
    const shifter = made.sheets.find((x) => x.id === sheet.id)!.groups!.find((g) => g.id === placed.group)!;
    const side = (kind: string) =>
      shifter.block!.points.find((p) => p.kind === kind && feed && (voltsOf(p.name) ?? -1) >= feed[0] - 0.3 && (voltsOf(p.name) ?? 99) <= feed[1] + 0.3);
    let ok = true;
    for (const p of bus) {
      const to = side(p.point.kind);
      const at = to && pointAt(made, placed.group, to.name);
      const was = made;
      if (at) made = joinPoint(made, sheet.id, p.at, at);
      ok &&= !!at && made !== was;
    }
    if (!ok || standardChecks(made).some((f) => f.key === key)) {
      why ||= `There was no clear way to wire the level shifter to ${group.name}. Add it from the Blocks shelf and join it by hand.`;
      continue;
    }
    next = made;
    done += 1;
  }
  return done ? next : why || "Nothing here needs a level shifter.";
}

/**
 * Puts the standard's protection block between a supply and the host's supply pins (#959): the supply's wire comes
 * off the host, and goes to the block's input; the block's output goes to the host. `keys` are "feed:<rail>".
 */
export function addGuard(d: ElectronicsDesign, keys: string[], built: BuiltBlock | undefined): ElectronicsDesign | string {
  const std = standardOf(d.board);
  const hostId = d.board?.standard?.host;
  const guard = std?.blocks?.power;
  if (!std || !hostId || !guard) return "This board's standard has no protection block.";
  if (!built) return NO_LIBRARY;
  let next = d;
  let done = 0;
  let why = "";
  for (const key of keys) {
    const rail = std.rails.find((r) => `feed:${r.name}` === key);
    const nl = netlist(next);
    const net = rail && nl.of.get(`${hostId}:${rail.pins[0]}`);
    if (!rail || !net) continue;
    // The supply: a block's power output on the rail's net.
    let from: { sheet: Sheet; at: P2; name: string } | undefined;
    for (const sheet of next.sheets)
      for (const g of sheet.groups ?? [])
        if (g.block && g.block.def !== guard.block)
          for (const p of pointsJoined(sheet, g))
            if (!from && p.joined && p.point.kind === "power-out" && netAt(nl, sheet.id, p.at) === net) from = { sheet, at: p.at, name: g.name };
    if (!from) {
      why ||= "The supply is a part of its own, not a block, so add the protection block by hand.";
      continue;
    }
    const open = unjoin(next, from.sheet, from.at, hostId);
    if (!open) {
      why ||= `${from.name}'s output is shared with something else, so add the protection block by hand.`;
      continue;
    }
    const block = built;
    const placed = placeBlock(open, from.sheet.id, block, spotBelow(open, from.sheet, block));
    if (!placed.group) continue;
    const input = block.spec.points.find((p) => p.kind === "power-in");
    const output = block.spec.points.find((p) => p.kind === "power-out");
    const inAt = input && pointAt(placed.design, placed.group, input.name);
    const outAt = output && pointAt(placed.design, placed.group, output.name);
    const pin = placedPins(placed.design).find((x) => x.part === hostId && x.pin === rail.pins[0]);
    let made = placed.design;
    if (inAt && outAt && pin) {
      made = joinPoint(made, from.sheet.id, from.at, inAt);
      made = joinPoint(made, from.sheet.id, outAt, pin.at);
    }
    if (made === placed.design || standardChecks(made).some((f) => f.key === key)) {
      why ||= `There was no clear way to wire the protection block to ${from.name}. Add it from the Blocks shelf and join it by hand.`;
      continue;
    }
    next = made;
    done += 1;
  }
  return done ? next : why || "Nothing here needs the protection block.";
}

/** The id of the library block a fix places on this board: the ID memory, the level shifter or the protection block. */
export function blockForFix(d: ElectronicsDesign, fix: string): string | undefined {
  const std = standardOf(d.board);
  return fix === "add-id" ? std?.blocks?.id?.block : fix === "add-shifter" ? "i2c-level-shifter" : fix === "add-guard" ? std?.blocks?.power?.block : undefined;
}
