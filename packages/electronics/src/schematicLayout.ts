/**
 * Lays a schematic out the way a person would draw it (#1000). The usual rules of thumb (Autodesk's "Top 10 tips",
 * ANSI Y14.15 practice as taught): signals flow from left to right, inputs left of what reads them and outputs right of
 * what drives them; supplies run along the top, higher voltages first; each job sits in a block of its own; and a
 * wire that would cross the sheet is a net label at each end instead. The microcontroller goes in the middle. What it
 * reads (buttons, sensors) stands in a column on its left and what it drives (motor drivers, lights) on its right,
 * each column joined to it by a bus. Supplies go in a row above, in the order the power flows. A block that only
 * hangs off another (a driver's motor terminals) sits beside that one, wired straight across.
 *
 * Nothing about the circuit changes: the same pins end up on the same nets, or the sheet is left as it was.
 */
import { GRID } from "./basics";
import { emptyBox, grow, key, onSegment, pinDirOnSheet, placeOnSheet, q, type Box } from "./geom";
import { groupBoxes, placedBox, unitOf } from "./groups";
import { eid, type BlockPoint, type ElectronicsDesign, type Id, type P2, type SchGroup, type Sheet } from "./model";
import { moveOnSheet } from "./edit";
import { netAt, netlist, pinKey, type Netlist } from "./nets";
import { joinPoint } from "./connect";

type Role = "core" | "power" | "input" | "output" | "follower" | "other";

interface Unit {
  id: string;
  /** What moves with it: a group's members, or loose symbols and the wires between them. */
  ids: Id[];
  box: Box;
  group?: SchGroup;
  /** The parts in it. */
  parts: Set<Id>;
  role: Role;
  /** Where it goes: its box's top left. */
  to?: P2;
  /** For a follower: the unit it hangs off. */
  partner?: string;
}

/** A thing on a net that a wire or label can start from: a block's point or a pin, and the way out from it. */
interface Anchor {
  at: P2;
  out: P2;
  unit: string;
  /** The block point, when it is one. */
  point?: BlockPoint;
}

export interface SchematicLayoutResult {
  design: ElectronicsDesign;
  /** False when the sheet was left alone, with why. */
  done: boolean;
  why?: string;
  /** Nets joined by a bus, by a label or by a short wire. */
  bused: number;
  labelled: number;
  wired: number;
}

const G = GRID;
const snap = (v: number) => q(Math.round(v / G) * G);
/** Space between blocks, mm. */
const GAP = 4 * G;
/** How far a label's wire stands out from a point. */
const STUB = 2 * G;
const OUT: Record<number, P2> = { 0: [1, 0], 90: [0, 1], 180: [-1, 0], 270: [0, -1] };
const MCU_PIN = /^(GPIO|GP|PA|PB|PC|PD|P\d|D\d|A\d)/i;

/**
 * Lays out one sheet. Supplies along the top, the microcontroller below them, inputs on its left and outputs on its
 * right, each side on a bus. Returns the design as it was, with `done` false, when there is nothing to lay out or the
 * nets could not be kept.
 */
export function layOutSchematic(given: ElectronicsDesign, sheetId: Id): SchematicLayoutResult {
  const none = (why: string): SchematicLayoutResult => ({ design: given, done: false, why, bused: 0, labelled: 0, wired: 0 });
  const sheetGiven = given.sheets.find((s) => s.id === sheetId);
  if (!sheetGiven) return none("There is no such sheet.");
  if (sheetGiven.use || sheetGiven.boxes?.length) return none("A sheet with sheet boxes keeps the layout you gave it.");
  // Mounting holes and other parts joined to nothing go in a row in one box of their own, not one by one.
  const d = gatherFixings(given, sheetId);
  const sheet0 = d.sheets.find((s) => s.id === sheetId)!;
  const before = netlist(d);
  const parts = new Map(d.parts.map((p) => [p.id, p]));
  const isPowerSym = (partId: Id) => !!d.defs[parts.get(partId)?.def ?? ""]?.symbol.power;

  // 1. Units: every group, and loose parts with the wires that join only them.
  const inGroup = new Set((sheet0.groups ?? []).flatMap((g) => g.members));
  const boxes = new Map(groupBoxes(d, sheet0).map((b) => [b.id, b.box]));
  const units: Unit[] = [];
  for (const g of sheet0.groups ?? []) {
    const box = boxes.get(g.id);
    if (!box) continue;
    const syms = sheet0.symbols.filter((s) => g.members.includes(s.id));
    units.push({ id: g.id, ids: [...g.members], box, group: g, parts: new Set(syms.map((s) => s.part)), role: "other" });
  }
  const loose = sheet0.symbols.filter((s) => !inGroup.has(s.id) && !isPowerSym(s.part));
  const pinsOf = (symId: Id): { at: P2; out: P2; name: string; part: Id; pin: string }[] => {
    const s = sheet0.symbols.find((x) => x.id === symId)!;
    const part = parts.get(s.part);
    const def = part && d.defs[part.def];
    if (!def) return [];
    const sym = unitOf(def.symbol, s.unit);
    return sym.pins
      .filter((p) => !p.hidden)
      .map((p) => ({ at: placeOnSheet([p.x, p.y], s), out: OUT[(pinDirOnSheet(p, s) + 180) % 360]!, name: p.name, part: s.part, pin: p.number }));
  };

  // Free wires fall into runs; a run that touches only loose parts holds them together, one that touches a group is
  // a connection between units and is drawn again.
  const free = sheet0.wires.filter((w) => !inGroup.has(w.id));
  const runOf = new Map<Id, number>();
  {
    const parent = free.map((_, i) => i);
    const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i]!)));
    for (let i = 0; i < free.length; i += 1)
      for (let j = i + 1; j < free.length; j += 1) {
        const a = free[i]!;
        const b = free[j]!;
        if (onSegment(a.a, b.a, b.b) || onSegment(a.b, b.a, b.b) || onSegment(b.a, a.a, a.b) || onSegment(b.b, a.a, a.b)) parent[find(i)] = find(j);
      }
    free.forEach((w, i) => runOf.set(w.id, find(i)));
  }
  const touches = (w: { a: P2; b: P2 }, p: P2) => onSegment(p, w.a, w.b);
  const groupPins = new Map<string, string>(); // point key -> unit id, for pins and points in groups
  for (const u of units) {
    for (const s of sheet0.symbols.filter((x) => u.ids.includes(x.id))) for (const p of pinsOf(s.id)) groupPins.set(key(...p.at), u.id);
    for (const pt of u.group?.block?.points ?? []) {
      const l = sheet0.labels.find((x) => x.id === pt.label);
      if (l) groupPins.set(key(l.x, l.y), u.id);
    }
  }
  // A loose microcontroller (a Pico placed as a part) is a unit of its own, as a group is: the wires to it join units.
  const hostPart = d.board?.standard?.host;
  const hub = (s: Sheet["symbols"][number]) => {
    const def = d.defs[parts.get(s.part)?.def ?? ""];
    return !!def && (s.part === hostPart || unitOf(def.symbol, s.unit).pins.filter((p) => MCU_PIN.test(p.name)).length >= 6);
  };
  const hubPins: P2[] = loose.filter(hub).flatMap((s) => pinsOf(s.id).map((p) => p.at));
  const runs = new Map<number, { wires: Id[]; syms: Set<Id>; group: boolean }>();
  for (const w of free) {
    const r = runOf.get(w.id)!;
    if (!runs.has(r)) runs.set(r, { wires: [], syms: new Set(), group: false });
    const run = runs.get(r)!;
    run.wires.push(w.id);
    for (const [k] of groupPins) {
      const [x, y] = k.split(",").map((v) => Number(v) / 1e4) as [number, number];
      if (touches(w, [x, y])) run.group = true;
    }
    if (hubPins.some((p) => touches(w, p))) run.group = true;
    for (const s of loose) if (pinsOf(s.id).some((p) => touches(w, p.at))) run.syms.add(s.id);
  }
  // Loose parts joined by a run of their own become one unit, with that run; a part keeps its own stubs to labels.
  const looseUnit = new Map<Id, number>();
  const clusters: { syms: Set<Id>; wires: Id[] }[] = [];
  const stubWires = new Set<Id>();
  for (const run of runs.values()) {
    if (run.group || !run.syms.size) continue;
    const owners = new Set([...run.syms].map((s) => looseUnit.get(s)).filter((x): x is number => x !== undefined));
    // A part's own stub out to a label goes with it but does not size it, so a sheet laid out twice comes out the same.
    if (run.syms.size === 1) for (const w of run.wires) stubWires.add(w);
    const merged = { syms: new Set(run.syms), wires: [...run.wires] };
    for (const o of owners) {
      for (const s of clusters[o]!.syms) merged.syms.add(s);
      merged.wires.push(...clusters[o]!.wires);
      clusters[o] = { syms: new Set(), wires: [] };
    }
    clusters.push(merged);
    for (const s of merged.syms) looseUnit.set(s, clusters.length - 1);
  }
  for (const s of loose)
    if (!looseUnit.has(s.id)) {
      clusters.push({ syms: new Set([s.id]), wires: [] });
      looseUnit.set(s.id, clusters.length - 1);
    }
  const keptWires = new Set<Id>();
  for (const c of clusters) {
    if (!c.syms.size) continue;
    const box = emptyBox();
    const ids: Id[] = [...c.syms, ...c.wires];
    for (const w of c.wires) keptWires.add(w);
    for (const sid of c.syms) {
      const s = sheet0.symbols.find((x) => x.id === sid)!;
      const def = d.defs[parts.get(s.part)?.def ?? ""];
      if (!def) continue;
      const b = placedBox(unitOf(def.symbol, s.unit), s);
      grow(grow(box, [b.x1, b.y1], 1.5), [b.x2, b.y2], 1.5);
    }
    for (const wid of c.wires) {
      if (stubWires.has(wid)) continue;
      const w = sheet0.wires.find((x) => x.id === wid)!;
      grow(grow(box, w.a), w.b);
    }
    const syms = [...c.syms].map((sid) => sheet0.symbols.find((x) => x.id === sid)!);
    units.push({ id: `loose:${[...c.syms][0]}`, ids, box: pad(box, G), parts: new Set(syms.map((s) => s.part)), role: "other" });
  }
  if (units.length < 2) return none("There is only one block on the sheet.");

  // 2. Strip what joins units: free wires (but those inside a loose unit), free junctions, free labels, power symbols.
  const pinPoints = new Set<string>();
  for (const s of sheet0.symbols) for (const p of pinsOf(s.id)) pinPoints.add(key(...p.at));
  const keptLabels = new Set<Id>();
  for (const l of sheet0.labels) {
    if (inGroup.has(l.id)) continue;
    // A label on a loose unit's own wire stays with it.
    const on = sheet0.wires.find((w) => keptWires.has(w.id) && touches(w, [l.x, l.y]));
    if (on) {
      keptLabels.add(l.id);
      units.find((u) => u.ids.includes(on.id))!.ids.push(l.id);
      continue;
    }
    // So does one set straight on a loose part's pin (GND on an LED's cathode).
    const pinned = loose.find((sym) => pinsOf(sym.id).some((p) => key(...p.at) === key(l.x, l.y)));
    const owner = pinned && units.find((u) => !u.group && u.ids.includes(pinned.id));
    if (owner) {
      keptLabels.add(l.id);
      owner.ids.push(l.id);
    }
  }
  const strip = new Set<Id>([
    ...free.filter((w) => !keptWires.has(w.id)).map((w) => w.id),
    ...sheet0.junctions.filter((j) => !inGroup.has(j.id)).map((j) => j.id),
    ...sheet0.labels.filter((l) => !inGroup.has(l.id) && !keptLabels.has(l.id)).map((l) => l.id),
  ]);
  const powerSyms = sheet0.symbols.filter((s) => !inGroup.has(s.id) && isPowerSym(s.part));
  // Free no-connect marks go with the unit whose pin they sit on.
  for (const n of sheet0.noConnects) {
    if (inGroup.has(n.id)) continue;
    const u = units.find((x) => sheet0.symbols.some((s) => x.ids.includes(s.id) && pinsOf(s.id).some((p) => key(...p.at) === key(n.x, n.y))));
    if (u) u.ids.push(n.id);
  }
  let next: ElectronicsDesign = {
    ...d,
    parts: d.parts.filter((p) => !powerSyms.some((s) => s.part === p.id)),
    sheets: d.sheets.map((s) =>
      s.id === sheetId
        ? {
            ...s,
            symbols: s.symbols.filter((x) => !powerSyms.includes(x)),
            wires: s.wires.filter((w) => !strip.has(w.id)),
            junctions: s.junctions.filter((j) => !strip.has(j.id)),
            labels: s.labels.filter((l) => !strip.has(l.id)),
            buses: [],
            busEntries: [],
          }
        : s,
    ),
  };

  // 3. Roles. The microcontroller's unit has the most general pins; supplies have only power points.
  const unitOfPart = new Map<Id, string>();
  for (const u of units) for (const p of u.parts) unitOfPart.set(p, u.id);
  const host = d.board?.standard?.host;
  const gpioCount = (u: Unit) =>
    Math.max(
      0,
      ...[...u.parts].map((p) => {
        const def = d.defs[parts.get(p)?.def ?? ""];
        return def ? def.symbol.pins.filter((x) => MCU_PIN.test(x.name)).length + (p === host ? 100 : 0) : 0;
      }),
    );
  const core = [...units].sort((a, b) => gpioCount(b) - gpioCount(a))[0]!;
  if (gpioCount(core) >= 6) core.role = "core";
  const powerKinds = new Set<BlockPoint["kind"]>(["power-in", "power-out", "ground"]);
  for (const u of units) {
    if (u.role === "core") continue;
    const pts = u.group?.block?.points ?? [];
    // Only supplies, or a source of power such as a USB socket, whose data lines then go by label.
    const source = pts.some((p) => p.kind === "power-out") && !pts.some((p) => p.kind === "power-in" || p.kind === "load");
    if (source || (pts.length && pts.every((p) => powerKinds.has(p.kind)) && pts.some((p) => p.kind !== "ground"))) u.role = "power";
  }

  // Where each before-net's pins are, by unit.
  const netUnits = new Map<string, Set<string>>();
  for (const n of before.nets) {
    const set = new Set<string>();
    for (const p of n.pins) {
      const u = unitOfPart.get(p.part);
      if (u) set.add(u);
    }
    netUnits.set(n.name, set);
  }
  // A supply: a net a block's power point is on, or one named like a supply.
  const powerNets = new Set<string>();
  for (const u of units)
    for (const p of u.group?.block?.points ?? []) {
      const l = sheet0.labels.find((x) => x.id === p.label);
      const net = l && netAt(before, sheetId, [l.x, l.y]);
      if (net && (p.kind === "power-in" || p.kind === "power-out" || p.kind === "ground")) powerNets.add(net);
    }
  const isSupply = (net: string) => {
    const n = before.nets.find((x) => x.name === net);
    return powerNets.has(net) || (!!n && n.names.some((x) => SUPPLY.test(shortName(x))));
  };
  // A point's side of its unit's box, and so its way out.
  const pointSide = (u: Unit, at: P2): P2 => {
    const b = u.box;
    const ds = [at[0] - b.x1, b.x2 - at[0], at[1] - b.y1, b.y2 - at[1]];
    const i = ds.indexOf(Math.min(...ds));
    return (
      [
        [-1, 0],
        [1, 0],
        [0, -1],
        [0, 1],
      ] as P2[]
    )[i]!;
  };
  const labelAt = (id: Id) => sheet0.labels.find((l) => l.id === id);
  const pointsOf = (u: Unit) =>
    (u.group?.block?.points ?? []).flatMap((p) => {
      const l = labelAt(p.label);
      return l ? [{ point: p, at: [l.x, l.y] as P2, out: pointSide(u, [l.x, l.y]), net: netAt(before, sheetId, [l.x, l.y]) }] : [];
    });

  // Inputs and outputs: what the microcontroller reads, and what it drives, by which way their signals face.
  const coreSignal = (net: string | undefined) => !!net && !isSupply(net) && netUnits.get(net)?.has(core.id);
  for (const u of units) {
    if (u.role !== "other") continue;
    let left = 0;
    let right = 0;
    for (const p of pointsOf(u))
      if (coreSignal(p.net)) {
        if (p.out[0] > 0) left += 1;
        else right += 1;
      }
    if (!u.group?.block)
      for (const s of sheet0.symbols.filter((x) => u.ids.includes(x.id)))
        for (const p of pinsOf(s.id)) {
          const net = before.of.get(pinKey(p.part, p.pin));
          if (coreSignal(net)) right += 1;
        }
    if (left + right) u.role = left > right ? "input" : "output";
  }
  // What hangs off one other block only (motor terminals off a driver) goes beside it.
  for (const u of units) {
    if (u.role !== "other") continue;
    const ties = new Map<string, number>();
    for (const n of before.nets) {
      const us = netUnits.get(n.name)!;
      if (!us.has(u.id) || isSupply(n.name)) continue;
      for (const o of us) if (o !== u.id) ties.set(o, (ties.get(o) ?? 0) + 1);
    }
    const best = [...ties].sort((a, b) => b[1] - a[1])[0];
    const partner = best && units.find((x) => x.id === best[0]);
    // Never round in a ring: what it would hang off must not hang off it.
    const ring = (x: Unit | undefined): boolean => !!x && (x === u || ring(units.find((y) => y.id === x.partner)));
    if (partner && partner.role !== "core" && !ring(partner)) {
      // Beside a supply it joins the supplies' row, next after it.
      u.role = partner.role === "power" ? "power" : "follower";
      u.partner = partner.id;
    }
  }
  if (core.role !== "core") for (const u of units) if (u.role === "other" && u !== core) u.role = "output";

  // 4. Places. The microcontroller's top left is at the origin.
  const w = (u: Unit) => u.box.x2 - u.box.x1;
  const h = (u: Unit) => u.box.y2 - u.box.y1;
  const coreY = (u: Unit): number => {
    const ys: number[] = [];
    for (const p of pointsOf(u)) {
      if (!p.net || isSupply(p.net)) continue;
      const n = before.nets.find((x) => x.name === p.net);
      for (const pin of n?.pins ?? []) if (core.parts.has(pin.part)) ys.push(pinAt(d, pin.part, pin.pin)?.[1] ?? 0);
    }
    return ys.length ? ys.reduce((a, b) => a + b, 0) / ys.length : -Infinity;
  };
  core.to = [0, 0];
  const longest = (side: Role) => Math.max(0, ...units.filter((u) => u.role === side).flatMap((u) => pointsOf(u).map((p) => p.point.name.length)));
  const busRight = snap(w(core) + 4 * G);
  const busLeft = snap(-4 * G);
  const colRight = snap(busRight + Math.max(6 * G, longest("output") * 1.1 + 4 * G));
  const colLeft = snap(busLeft - Math.max(6 * G, longest("input") * 1.1 + 4 * G));
  /** Sets what hangs off a unit beside it, outwards, one under another. Gives the lowest point used. */
  const beside = (u: Unit, outwards: 1 | -1): number => {
    let fy = u.to![1];
    let low = u.to![1] - h(u);
    for (const f of units.filter((x) => x.role === "follower" && x.partner === u.id)) {
      f.to = [snap(outwards > 0 ? u.to![0] + w(u) + GAP : u.to![0] - GAP - w(f)), snap(fy)];
      fy -= h(f) + GAP;
      low = Math.min(low, beside(f, outwards));
    }
    return Math.min(low, fy + GAP);
  };
  const stack = (role: Role, x: (u: Unit) => number) => {
    let y = 0;
    for (const u of units.filter((x) => x.role === role).sort((a, b) => coreY(b) - coreY(a))) {
      u.to = [snap(x(u)), snap(y)];
      y = beside(u, role === "input" ? -1 : 1) - GAP;
    }
    return y;
  };
  const bottomR = stack("output", () => colRight);
  const bottomL = stack("input", (u) => colLeft - w(u));
  // The mounting holes' box goes under the inputs, where there is usually room.
  const fixed = units.find((u) => u.group && !sheetGiven.groups?.some((g) => g.id === u.group!.id));
  if (fixed && fixed.role === "other") fixed.to = [snap(colLeft - w(fixed)), snap(Math.min(bottomL, -h(core) - GAP))];
  let y = Math.min(bottomR, bottomL, -h(core) - GAP);
  for (const u of units.filter((x) => x.role === "other" || (x.role === "follower" && !units.some((p) => p.id === x.partner && p.role !== "follower")))) {
    if (u.to) continue;
    u.to = [colRight, snap(y)];
    y = beside(u, 1) - GAP;
  }
  // Supplies in a row above, in the order the power flows; a row too long folds.
  const powers = units.filter((u) => u.role === "power");
  const depth = flowDepth(powers, pointsOf);
  // A supply's hanger-on (a battery's socket) comes straight after it.
  const rank = (u: Unit): number => (u.partner && depth.has(u.partner) ? rank(units.find((x) => x.id === u.partner)!) + 0.5 : depth.get(u.id)!);
  powers.sort((a, b) => rank(a) - rank(b) || a.box.x1 - b.box.x1);
  const placed = units.filter((u) => u.to);
  const left = Math.min(0, ...placed.map((u) => u.to![0]));
  const right = Math.max(w(core), ...placed.map((u) => u.to![0] + w(u)));
  const rowWidth = Math.max(right - left, 300);
  const rows: Unit[][] = [[]];
  let x = left;
  for (const u of powers) {
    if (x > left && x + w(u) > left + rowWidth) {
      rows.push([]);
      x = left;
    }
    rows[rows.length - 1]!.push(u);
    u.to = [snap(x), 0];
    x += w(u) + GAP;
  }
  let top = GAP;
  for (const row of rows.reverse()) {
    const tall = Math.max(0, ...row.map(h));
    for (const u of row) u.to = [u.to![0], snap(top + tall)];
    top += tall + GAP;
  }
  // Move each unit: its box's top left to its place.
  for (const u of units) {
    if (!u.to) continue;
    const dx = snap(u.to[0] - u.box.x1);
    const dy = snap(u.to[1] - u.box.y2);
    next = moveOnSheet(next, sheetId, u.ids, dx, dy);
    u.box = { x1: u.box.x1 + dx, x2: u.box.x2 + dx, y1: u.box.y1 + dy, y2: u.box.y2 + dy };
  }

  // 5. Join the nets again. Each before-net now falls in pieces; each piece takes a bus entry, a label or a wire.
  const sheetNow = () => next.sheets.find((s) => s.id === sheetId)!;
  /** No net now holds pins of two nets that were apart. */
  const clean = (nl: Netlist) => nl.nets.every((n) => new Set(n.pins.map((p) => before.of.get(pinKey(p.part, p.pin)))).size <= 1);
  const unitById = new Map(units.map((u) => [u.id, u]));
  const anchorsOf = (nl: Netlist): Map<string, Anchor[]> => {
    const s = sheetNow();
    const out = new Map<string, Anchor[]>(); // now-net -> anchors
    const add = (net: string | undefined, a: Anchor) => net && (out.get(net) ?? out.set(net, []).get(net)!).push(a);
    for (const u of units)
      for (const p of u.group?.block?.points ?? []) {
        const l = s.labels.find((x) => x.id === p.label);
        if (l) add(netAt(nl, sheetId, [l.x, l.y]), { at: [l.x, l.y], out: pointSide(u, [l.x, l.y]), unit: u.id, point: p });
      }
    for (const sym of s.symbols) {
      const u = unitOfPart.get(sym.part);
      if (!u) continue;
      // A pin on no net yet is a piece of its own.
      for (const p of pinsNow(next, sheetId, sym.id))
        add(nl.of.get(pinKey(p.part, p.pin)) ?? `lone:${pinKey(p.part, p.pin)}`, { at: p.at, out: p.out, unit: u });
    }
    return out;
  };

  // Names: the one a person would write. A supply by what gives it, a signal by its point; never one in use.
  const mid = netlist(next);
  const midNames = new Set(mid.nets.flatMap((n) => n.names));
  const pieces = new Map<string, string[]>(); // before-net -> now-nets
  const piece = (owner: string | undefined, name: string) => owner && (pieces.get(owner) ?? pieces.set(owner, []).get(owner)!).push(name);
  for (const n of mid.nets) piece(before.of.get(pinKey(n.pins[0]?.part ?? "", n.pins[0]?.pin ?? "")), n.name);
  for (const n of before.nets)
    for (const p of n.pins) if (p.sheet === sheetId && !mid.of.has(pinKey(p.part, p.pin))) piece(n.name, `lone:${pinKey(p.part, p.pin)}`);
  const broken = [...pieces].filter(([, p]) => p.length > 1);
  const anchors = anchorsOf(mid);
  const nameFor = new Map<string, string>();
  const wanted = new Map<string, string[]>();
  for (const [net] of broken) {
    const n = before.nets.find((x) => x.name === net)!;
    const plain = n.names.filter((x) => !/^[A-Z][A-Z0-9]*\d\./i.test(x) && !x.startsWith("Net-("));
    const points = (pieces.get(net) ?? []).flatMap((p) => anchors.get(p) ?? []).filter((a) => a.point);
    const source = points.find((a) => a.point!.kind === "power-out") ?? points.find((a) => unitById.get(a.unit)?.role !== "core") ?? points[0];
    const tail = source ? shortName(sheet0.labels.find((l) => l.id === source.point!.label)?.name ?? source.point!.name) : undefined;
    const tag = source && unitById.get(source.unit)?.group?.block?.tag;
    const c: string[] = [];
    // "OUT" says nothing of what it is, so a supply whose point is not named like one carries its block's tag.
    const tagged = tag && tail ? (tail.toUpperCase().startsWith(tag.replace(/\d+$/, "")) ? tag : `${tag}_${tail}`) : undefined;
    // A net with no name of its own and no block's point (an LED wired to a Pico) goes by the microcontroller's pin.
    const corePin = n.pins.find((x) => core.parts.has(x.part));
    const pinName = corePin && pinNameOf(d, corePin.part, corePin.pin);
    const mcu = pinName && !/^~?$/.test(pinName) ? [pinName] : [];
    if (isSupply(net))
      c.push(...plain.filter((x) => SUPPLY.test(x)), ...(tail && SUPPLY.test(tail) ? [tail] : []), ...plain, ...(tagged ? [tagged] : []), ...mcu);
    else c.push(...plain, ...(tail ? [tail] : []), ...(tagged ? [tagged] : []), ...mcu);
    c.push(net);
    wanted.set(net, c.map(cleanName).filter(Boolean));
  }
  // Give each net its first free choice; a choice two nets want goes to neither, unless it is already theirs.
  const counts = new Map<string, number>();
  for (const c of wanted.values()) for (const x of new Set(c)) counts.set(x, (counts.get(x) ?? 0) + 1);
  const taken = new Set<string>();
  for (const [net, c] of wanted) {
    const own = new Set(before.nets.find((x) => x.name === net)!.names);
    const pick = c.find((x) => !taken.has(x) && (own.has(x) || (!midNames.has(x) && counts.get(x) === 1))) ?? `N_${taken.size + 1}`;
    taken.add(pick);
    nameFor.set(net, pick);
  }

  // The buses: one each side of the microcontroller, for its signals to the columns.
  const coreBox = core.box;
  const busX = { left: snap(coreBox.x1 + busLeft), right: snap(coreBox.x1 + busRight) };
  const onBus: Record<"left" | "right", { y: number; name: string }[]> = { left: [], right: [] };
  let bused = 0;
  let labelled = 0;
  let wired = 0;
  const tryEdit = (edit: (x: ElectronicsDesign) => ElectronicsDesign): boolean => {
    const was = next;
    const tried = edit(next);
    if (tried === was) return false;
    const nl = netlist(tried);
    if (!clean(nl)) return false;
    next = tried;
    return true;
  };
  /** A piece of wire runs over no other block, nor over a symbol of its own block. */
  const blocked = (a: P2, b: P2, own: string) =>
    units.some((u) => u.id !== own && crosses(a, b, u.box, 0.01)) ||
    sheetNow().symbols.some((sym) => {
      if (!unitById.get(own)?.ids.includes(sym.id)) return false;
      const def = next.defs[next.parts.find((p) => p.id === sym.part)?.def ?? ""];
      return !!def && crosses(a, b, placedBox(unitOf(def.symbol, sym.unit), sym), 0.01);
    });
  /** A stub out of an anchor, with a label on its end. */
  const stub = (a: Anchor, name: string): boolean => {
    const dirs: P2[] = [a.out, [-a.out[1], a.out[0]], [a.out[1], -a.out[0]]];
    for (const len of [STUB, 3 * G, 4 * G])
      for (const u of dirs) {
        const end: P2 = [q(a.at[0] + u[0] * len), q(a.at[1] + u[1] * len)];
        if (blocked(a.at, end, a.unit)) continue;
        const ok = tryEdit((x) =>
          withSheet(x, sheetId, (s) => ({
            ...s,
            wires: [...s.wires, { id: eid("w"), a: a.at, b: end }],
            labels: [...s.labels, { id: eid("lb"), name, x: end[0], y: end[1], ...(u[0] < 0 ? { rot: 180 as const } : {}) }],
          })),
        );
        if (ok) return true;
      }
    return false;
  };
  /** A wire from an anchor across to its side's bus, with an entry and a label. */
  const toBus = (a: Anchor, side: "left" | "right", name: string): boolean => {
    const bx = busX[side];
    // Points face the bus; it is on the anchor's way out.
    const toward = Math.sign(bx - a.at[0]);
    if (a.out[0] !== toward) return false;
    const end: P2 = [q(bx - toward * G), a.at[1]];
    if (Math.abs(end[0] - a.at[0]) < G / 2) return false;
    if (blocked(a.at, end, a.unit)) return false;
    const ok = tryEdit((x) =>
      withSheet(x, sheetId, (s) => ({
        ...s,
        wires: [...s.wires, { id: eid("w"), a: a.at, b: end }],
        labels: [...s.labels, { id: eid("lb"), name, x: end[0], y: end[1], ...(toward > 0 ? { rot: 180 as const } : {}) }],
        busEntries: [...(s.busEntries ?? []), { id: eid("be"), x: bx, y: q(a.at[1] - G), dx: (toward > 0 ? -1 : 1) as 1 | -1, dy: 1 as const }],
      })),
    );
    if (ok) onBus[side].push({ y: a.at[1], name });
    return ok;
  };

  // Followers first: straight across to their partner where the names match.
  for (const [net, ps] of broken) {
    const name = nameFor.get(net)!;
    const as = ps.map((p) => anchors.get(p) ?? []);
    const units2 = as.map((list) => list[0]?.unit);
    if (ps.length === 2 && units2.some((u) => unitById.get(u ?? "")?.role === "follower")) {
      const [a, b] = [as[0]!.find((x) => x.point) ?? as[0]![0], as[1]!.find((x) => x.point) ?? as[1]![0]];
      if (a && b && tryEdit((x) => joinPoint(x, sheetId, a.at, b.at))) {
        wired += 1;
        continue;
      }
    }
    let viaBus = false;
    for (const piece of ps) {
      const list = anchors.get(piece) ?? [];
      // A point on a block's outline before a pin inside it; on the microcontroller, a pin facing the bus.
      const order = [...list].sort((a, b) => Number(!!b.point) - Number(!!a.point));
      let done = false;
      if (!isSupply(net)) {
        for (const a of order) {
          const u = unitById.get(a.unit)!;
          const side =
            u.role === "input" || (u.role === "core" && a.out[0] < 0) ? "left" : u.role === "output" || (u.role === "core" && a.out[0] > 0) ? "right" : null;
          if (side && toBus(a, side, name)) {
            done = true;
            viaBus = true;
            break;
          }
        }
      }
      for (const a of order) {
        if (done) break;
        done = stub(a, name);
      }
    }
    if (viaBus) bused += 1;
    else labelled += 1;
  }
  // Draw the buses through their entries, and name them for what they carry. With both sides in use they meet under
  // the microcontroller, so what it reads and what it drives are seen to be one bus. The name is written at the
  // first point, the foot, where there is room.
  const sides = (["left", "right"] as const).filter((x) => onBus[x].length);
  if (sides.length) {
    const all = sides.flatMap((x) => onBus[x]);
    const names = [...new Set(all.map((e) => e.name))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    const name = `{${names.join(" ")}}`;
    const foot = snap(Math.min(coreBox.y1, ...all.map((e) => e.y)) - 2 * G);
    const top = (x: "left" | "right") => snap(Math.max(...onBus[x].map((e) => e.y)) + G);
    const mid = snap((busX.left + busX.right) / 2);
    const runs: P2[][] =
      sides.length === 2
        ? [
            [
              [mid, foot],
              [busX.left, foot],
              [busX.left, top("left")],
            ],
            [
              [mid, foot],
              [busX.right, foot],
              [busX.right, top("right")],
            ],
          ]
        : [
            [
              [busX[sides[0]!], foot],
              [busX[sides[0]!], top(sides[0]!)],
            ],
          ];
    next = withSheet(next, sheetId, (s) => ({ ...s, buses: [...(s.buses ?? []), ...runs.map((pts) => ({ id: eid("bus"), name, pts }))] }));
  }

  // 6. Same pins on the same nets, or nothing changes.
  const after = netlist(next);
  const same = before.nets.every((n) => {
    const names = new Set(n.pins.map((p) => after.of.get(pinKey(p.part, p.pin))));
    return n.pins.length < 2 || (names.size === 1 && !names.has(undefined));
  });
  if (!same || !clean(after)) return none("Some connections could not be drawn again, so the sheet is as it was.");
  return { design: next, done: true, bused, labelled, wired };
}

/** Supplies' order: how many supplies the power passes through before each. */
function flowDepth(powers: Unit[], pointsOf: (u: Unit) => { point: BlockPoint; net?: string }[]): Map<string, number> {
  const feeds = new Map<string, Set<string>>(); // unit -> units it feeds
  const outs = new Map<string, string[]>(); // net -> units giving it
  for (const u of powers)
    for (const p of pointsOf(u)) if (p.point.kind === "power-out" && p.net) (outs.get(p.net) ?? outs.set(p.net, []).get(p.net)!).push(u.id);
  for (const u of powers)
    for (const p of pointsOf(u))
      if (p.point.kind === "power-in" && p.net)
        for (const from of outs.get(p.net) ?? []) if (from !== u.id) (feeds.get(from) ?? feeds.set(from, new Set()).get(from)!).add(u.id);
  const depth = new Map(powers.map((u) => [u.id, 0]));
  for (let i = 0; i < powers.length; i += 1)
    for (const [from, to] of feeds) for (const t of to) if (depth.get(t)! < depth.get(from)! + 1) depth.set(t, Math.min(powers.length, depth.get(from)! + 1));
  return depth;
}

const SUPPLY = /^[+]?(gnd|0v|vss|vbus|vsys|vbat|bat[+]?|vin|vcc|vdd|vm|v\+|\d+(\.\d+)?v\d*)$/i;
/** A block's own net name without its tag: "REG1.3V3" is "3V3". */
const shortName = (n: string) => n.replace(/^[A-Z][A-Z0-9]*\d\./i, "");
/** A net name a person would type: letters, digits, + and _. */
const cleanName = (n: string) => n.replace(/[^\w+\-.]/g, "_");

const pad = (b: Box, by: number): Box => ({ x1: b.x1 - by, y1: b.y1 - by, x2: b.x2 + by, y2: b.y2 + by });
/** Whether a straight piece passes through a box (more than touching its edge). */
function crosses(a: P2, b: P2, box: Box, eps: number): boolean {
  const [x1, x2] = [Math.min(a[0], b[0]), Math.max(a[0], b[0])];
  const [y1, y2] = [Math.min(a[1], b[1]), Math.max(a[1], b[1])];
  return x2 > box.x1 + eps && x1 < box.x2 - eps && y2 > box.y1 + eps && y1 < box.y2 - eps;
}

function withSheet(d: ElectronicsDesign, sheetId: Id, change: (s: Sheet) => Sheet): ElectronicsDesign {
  return { ...d, sheets: d.sheets.map((s) => (s.id === sheetId ? change(s) : s)) };
}

/** A part's pin's name on its symbol: GPIO2 for pin 4 of a Pico. */
function pinNameOf(d: ElectronicsDesign, partId: Id, pin: string): string | undefined {
  const def = d.defs[d.parts.find((p) => p.id === partId)?.def ?? ""];
  return def?.symbol.pins.find((p) => p.number === pin)?.name;
}

/** Where a pin of a part is on its sheet. */
function pinAt(d: ElectronicsDesign, partId: Id, pin: string): P2 | null {
  for (const s of d.sheets)
    for (const sym of s.symbols) {
      if (sym.part !== partId) continue;
      const p = pinsNow(d, s.id, sym.id).find((x) => x.pin === pin);
      if (p) return p.at;
    }
  return null;
}

/** A symbol's pins where they are now, each with its way out. */
function pinsNow(d: ElectronicsDesign, sheetId: Id, symId: Id): { at: P2; out: P2; part: Id; pin: string }[] {
  const s = d.sheets.find((x) => x.id === sheetId)?.symbols.find((x) => x.id === symId);
  const part = s && d.parts.find((p) => p.id === s.part);
  const def = part && d.defs[part.def];
  if (!s || !def) return [];
  return unitOf(def.symbol, s.unit)
    .pins.filter((p) => !p.hidden)
    .map((p) => ({ at: placeOnSheet([p.x, p.y], s), out: OUT[(pinDirOnSheet(p, s) + 180) % 360]!, part: s.part, pin: p.number }));
}

/** A part with nothing to join: a mounting hole, a fiducial, a logo. */
const FIXING = /mounting ?hole|fiducial|logo/i;

/**
 * Mounting holes and the like, loose on the sheet and joined to nothing, set in a row in a group of their own
 * ("Mounting holes"), so the layout moves them as one small labelled box. The nets do not change.
 */
export function gatherFixings(d: ElectronicsDesign, sheetId: Id): ElectronicsDesign {
  const sheet = d.sheets.find((s) => s.id === sheetId);
  if (!sheet) return d;
  const inGroup = new Set((sheet.groups ?? []).flatMap((g) => g.members));
  const parts = new Map(d.parts.map((p) => [p.id, p]));
  const touched = new Set<string>();
  for (const w of sheet.wires) touched.add(key(...w.a)).add(key(...w.b));
  for (const l of sheet.labels) touched.add(key(l.x, l.y));
  const fixings = sheet.symbols.filter((s) => {
    if (inGroup.has(s.id)) return false;
    const def = d.defs[parts.get(s.part)?.def ?? ""];
    if (!def || def.symbol.power) return false;
    const pins = unitOf(def.symbol, s.unit).pins.filter((p) => !p.hidden);
    const free = pins.every((p) => !touched.has(key(...placeOnSheet([p.x, p.y], s))));
    return free && (!pins.length || FIXING.test(def.name) || FIXING.test(parts.get(s.part)?.value ?? ""));
  });
  if (fixings.length < 2) return d;
  // A row along the first one's line, a few grid steps apart, in the order of their references.
  const ref = (id: Id) => parts.get(sheet.symbols.find((s) => s.id === id)!.part)?.ref ?? "";
  fixings.sort((a, b) => ref(a.id).localeCompare(ref(b.id), undefined, { numeric: true }));
  const y0 = fixings[0]!.y;
  let x = fixings[0]!.x;
  let next = d;
  for (const f of fixings) {
    const def = d.defs[parts.get(f.part)!.def]!;
    const b = placedBox(unitOf(def.symbol, f.unit), f);
    const w = Math.max(b.x2 - b.x1, 2 * G);
    next = moveOnSheet(next, sheetId, [f.id, ...sheet.noConnects.filter((n) => onPinOf(d, f, n)).map((n) => n.id)], snap(x - b.x1), q(y0 - f.y));
    x += w + 4 * G;
  }
  const holes = fixings.every((f) => /mounting ?hole/i.test(d.defs[parts.get(f.part)!.def]!.name));
  const group: SchGroup = { id: eid("gr"), name: holes ? "Mounting holes" : "Fixings", members: fixings.map((f) => f.id) };
  return withSheet(next, sheetId, (s) => ({ ...s, groups: [...(s.groups ?? []), group] }));
}

/** A no-connect mark on one of a symbol's pins. */
function onPinOf(d: ElectronicsDesign, sym: Sheet["symbols"][number], n: { x: number; y: number }): boolean {
  const def = d.defs[d.parts.find((p) => p.id === sym.part)?.def ?? ""];
  return !!def && unitOf(def.symbol, sym.unit).pins.some((p) => key(...placeOnSheet([p.x, p.y], sym)) === key(n.x, n.y));
}
