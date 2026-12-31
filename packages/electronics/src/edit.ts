import { insideCopper } from "./pcb/inside";
import { key, onSegment, placeOnSheet, q } from "./geom";
import { GRID } from "./basics";
import { groupBoxes, placedBox, tidy } from "./groups";
import {
  eid,
  isPower,
  type Board,
  type ComponentDef,
  type ElectronicsDesign,
  type Id,
  type LabelShape,
  type NetLabel,
  type P2,
  type Part,
  type Placement,
  type Rot,
  type SchSymbol,
  type Shape,
  type Sheet,
  type Side,
  type Wire,
} from "./model";

/**
 * Edits to a design. Each returns a new design and leaves the old one alone, so the history store can keep both.
 */

/** The next free reference for a prefix: R1, R2… Gaps are filled, so deleting R2 gives the next resistor R2. */
export function nextRef(d: ElectronicsDesign, prefix: string): string {
  const used = new Set(d.parts.map((p) => p.ref));
  for (let n = 1; ; n += 1) if (!used.has(`${prefix}${n}`)) return `${prefix}${n}`;
}

/** A stable key for a component, so placing the same one twice keeps one copy in the design. */
export function defKey(def: ComponentDef): string {
  const text = JSON.stringify(def);
  let h = 2166136261;
  for (let i = 0; i < text.length; i += 1) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return `${
    def.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "") || "part"
  }-${(h >>> 0).toString(36)}`;
}

export interface Placed {
  design: ElectronicsDesign;
  part: Part;
  symbol: SchSymbol;
}

/** Places a new part on a sheet. The component is copied into the design the first time it is used. */
export function placePart(
  d: ElectronicsDesign,
  sheet: Id,
  def: ComponentDef,
  at: { x: number; y: number; rot?: Rot; mirror?: boolean },
  opts: { value?: string; pkg?: number } = {},
): Placed {
  const k = defKey(def);
  const part: Part = {
    id: eid("pt"),
    def: k,
    ref: nextRef(d, def.prefix),
    value: opts.value ?? def.value ?? def.name,
    pkg: def.packages[opts.pkg ?? 0] ? (opts.pkg ?? 0) : 0,
  };
  const symbol: SchSymbol = { id: eid("sy"), part: part.id, unit: 1, x: at.x, y: at.y, rot: at.rot ?? 0, ...(at.mirror ? { mirror: true } : {}) };
  const design: ElectronicsDesign = {
    ...d,
    defs: d.defs[k] ? d.defs : { ...d.defs, [k]: def },
    parts: [...d.parts, part],
    sheets: d.sheets.map((s) => (s.id === sheet ? { ...s, symbols: [...s.symbols, symbol] } : s)),
  };
  return { design, part, symbol };
}

/** Room left round something new on a sheet, so its pins and labels are clear of its neighbours'. */
const ROOM = 4 * GRID;
/** A sheet's rows are at most this wide before a new part starts a row underneath. */
const ROW = 200;

/**
 * Where a box of `w` by `h` can go on a sheet without landing on anything: the first clear spot, a few grid steps
 * (`room`) from its neighbours, reading along rows from the top left of what is there, so new parts sit close to the rest
 * and the sheet stays about as wide as it is, or `row` wide. Gives the box's top left, on the grid.
 */
export function freeBoxOnSheet(
  d: ElectronicsDesign,
  sheet: Sheet,
  w: number,
  h: number,
  { room = ROOM, row = ROW }: { room?: number; row?: number } = {},
): { x: number; y: number } {
  const parts = new Map(d.parts.map((p) => [p.id, p]));
  const taken: { x1: number; y1: number; x2: number; y2: number }[] = [];
  for (const s of sheet.symbols) {
    const sd = d.defs[parts.get(s.part)?.def ?? ""];
    if (sd) taken.push(placedBox(sd.symbol, s));
  }
  // The rows start level with the highest part, not a wire looping over the top, so they never climb.
  const tops = taken.map((b) => b.y2);
  for (const g of groupBoxes(d, sheet)) taken.push(g.box);
  for (const wire of sheet.wires)
    taken.push({
      x1: Math.min(wire.a[0], wire.b[0]),
      x2: Math.max(wire.a[0], wire.b[0]),
      y1: Math.min(wire.a[1], wire.b[1]),
      y2: Math.max(wire.a[1], wire.b[1]),
    });
  // A label reads to the right of its spot.
  for (const l of sheet.labels)
    taken.push({
      x1: l.x - (l.rot === 180 ? 2 * GRID + l.name.length * 1.3 : 0),
      x2: l.x + (l.rot === 180 ? 0 : 2 * GRID + l.name.length * 1.3),
      y1: l.y - GRID / 2,
      y2: l.y + GRID / 2,
    });
  const on = (n: number) => q(Math.round(n / GRID) * GRID);
  if (!taken.length) return { x: 0, y: 0 };
  const x0 = Math.min(...taken.map((b) => b.x1));
  const x1 = Math.max(...taken.map((b) => b.x2));
  const top = tops.length ? Math.max(...tops) : Math.max(...taken.map((b) => b.y2));
  const bottom = Math.min(...taken.map((b) => b.y1));
  const right = Math.max(x0 + row, x1) - w;
  const clear = (x: number, y: number) => taken.every((b) => x + w + room <= b.x1 || x - room >= b.x2 || y - h - room >= b.y2 || y + room <= b.y1);
  for (let y = on(top); y - h >= bottom - room - GRID; y = q(y - GRID)) for (let x = on(x0); x <= right; x = q(x + GRID)) if (clear(x, y)) return { x, y };
  // Full: a new row under everything.
  return { x: on(x0), y: on(bottom - room) };
}

/** Where a new symbol can go on a sheet without landing on anything: see `freeBoxOnSheet`. */
export function freeSpotOnSheet(d: ElectronicsDesign, sheet: Sheet, def: ComponentDef): { x: number; y: number } {
  const own = placedBox(def.symbol, { x: 0, y: 0, rot: 0 });
  const at = freeBoxOnSheet(d, sheet, own.x2 - own.x1, own.y2 - own.y1);
  // Onto the grid down and to the right, never up into the row above.
  return { x: q(Math.ceil((at.x - own.x1) / GRID - 1e-6) * GRID), y: q(Math.floor((at.y - own.y2) / GRID + 1e-6) * GRID) };
}

/**
 * Places a new part from the PCB view (Components on the board). The part is one part of the design, so its symbol
 * goes on the schematic too, in a free spot on the sheet, and its footprint lands on the board where it was put.
 * The board then matches the schematic: Push to PCB has nothing to list for it. Null when the part has no footprint.
 */
export function placePartOnBoard(
  d: ElectronicsDesign,
  sheet: Id,
  def: ComponentDef,
  at: { x: number; y: number; rot?: number; side?: Side },
  opts: { value?: string; pkg?: number } = {},
): Placed | null {
  const pkg = def.packages[opts.pkg ?? 0] ?? def.packages[0];
  const on = d.sheets.find((s) => s.id === sheet) ?? d.sheets[0];
  if (!pkg || !on || !d.board) return null;
  const placed = placePart(d, on.id, def, freeSpotOnSheet(d, on, def), opts);
  const board = placed.design.board!;
  const placement: Placement = {
    part: placed.part.id,
    x: q(at.x),
    y: q(at.y),
    rot: at.rot ?? 0,
    side: at.side ?? "top",
    ref: placed.part.ref,
    footprint: pkg.footprint.name,
  };
  return { ...placed, design: { ...placed.design, board: { ...board, placements: [...board.placements, placement] } } };
}

/** Removes parts, with their symbols. The board keeps its footprints until the next push lists them. */
export function removeParts(d: ElectronicsDesign, ids: Id[]): ElectronicsDesign {
  const gone = new Set(ids);
  const parts = d.parts.filter((p) => !gone.has(p.id));
  const used = new Set(parts.map((p) => p.def));
  return {
    ...d,
    parts,
    defs: Object.fromEntries(Object.entries(d.defs).filter(([k]) => used.has(k))),
    sheets: d.sheets.map((s) => ({ ...s, symbols: s.symbols.filter((y) => !gone.has(y.part)) })),
  };
}

export function addWire(d: ElectronicsDesign, sheet: Id, a: [number, number], b: [number, number]): ElectronicsDesign {
  if (a[0] === b[0] && a[1] === b[1]) return d;
  return { ...d, sheets: d.sheets.map((s) => (s.id === sheet ? { ...s, wires: [...s.wires, { id: eid("w"), a, b }] } : s)) };
}

export function addLabel(d: ElectronicsDesign, sheet: Id, name: string, x: number, y: number): ElectronicsDesign {
  return { ...d, sheets: d.sheets.map((s) => (s.id === sheet ? { ...s, labels: [...s.labels, { id: eid("lb"), name, x, y }] } : s)) };
}

/** Real parts, power symbols left out. */
export const realParts = (d: ElectronicsDesign): Part[] => d.parts.filter((p) => !isPower(d, p));

// ---------------------------------------------------------------- sheets

const onSheet = (d: ElectronicsDesign, sheet: Id, change: (s: Sheet) => Sheet): ElectronicsDesign => ({
  ...d,
  sheets: d.sheets.map((s) => (s.id === sheet ? change(s) : s)),
});

/** Where each pin of the given symbols sits, as "x,y" keys to points. */
function pinPoints(d: ElectronicsDesign, sheet: Sheet, ids: Set<Id>): P2[] {
  const parts = new Map(d.parts.map((p) => [p.id, p]));
  const out: P2[] = [];
  for (const s of sheet.symbols) {
    if (!ids.has(s.id)) continue;
    const def = d.defs[parts.get(s.part)?.def ?? ""];
    for (const pin of def?.symbol.pins ?? []) out.push(placeOnSheet([pin.x, pin.y], s));
  }
  return out;
}

/**
 * Changes symbols and carries the wire ends on their pins along, so a part stays wired when it moves or turns.
 * Wires that are selected themselves are left to the caller.
 */
function changeSymbols(d: ElectronicsDesign, sheetId: Id, ids: Set<Id>, change: (s: SchSymbol) => SchSymbol, held: Set<Id> = new Set()): ElectronicsDesign {
  const sheet = d.sheets.find((s) => s.id === sheetId);
  if (!sheet) return d;
  const before = pinPoints(d, sheet, ids);
  const symbols = sheet.symbols.map((s) => (ids.has(s.id) ? change(s) : s));
  const after = pinPoints(d, { ...sheet, symbols }, ids);
  const moved = new Map(before.map((p, i) => [key(p[0], p[1]), after[i]!]));
  const end = (p: P2): P2 => moved.get(key(p[0], p[1])) ?? p;
  const wires = sheet.wires.map((w) => (held.has(w.id) ? w : { ...w, a: end(w.a), b: end(w.b) })).filter((w) => key(w.a[0], w.a[1]) !== key(w.b[0], w.b[1]));
  return onSheet(d, sheetId, (s) => ({ ...s, symbols, wires }));
}

/** Moves the picked things on a sheet. Wires on a moved part's pins stretch to follow it. */
export function moveOnSheet(d: ElectronicsDesign, sheetId: Id, ids: Id[], dx: number, dy: number): ElectronicsDesign {
  if (!dx && !dy) return d;
  const set = new Set(ids);
  const at = <T extends { x: number; y: number }>(o: T): T => ({ ...o, x: q(o.x + dx), y: q(o.y + dy) });
  const next = changeSymbols(d, sheetId, set, at, set);
  const shift = (p: P2): P2 => [q(p[0] + dx), q(p[1] + dy)];
  // A wire that is dragged on its own keeps its neighbours: their ends on its ends come along.
  const ends = new Set(
    (next.sheets.find((s) => s.id === sheetId)?.wires ?? []).filter((w) => set.has(w.id)).flatMap((w) => [key(w.a[0], w.a[1]), key(w.b[0], w.b[1])]),
  );
  const follow = (p: P2): P2 => (ends.has(key(p[0], p[1])) ? shift(p) : p);
  return onSheet(next, sheetId, (s) => ({
    ...s,
    wires: s.wires
      .map((w) => (set.has(w.id) ? { ...w, a: shift(w.a), b: shift(w.b) } : ends.size ? { ...w, a: follow(w.a), b: follow(w.b) } : w))
      .filter((w) => key(w.a[0], w.a[1]) !== key(w.b[0], w.b[1])),
    labels: s.labels.map((l) => (set.has(l.id) ? at(l) : l)),
    junctions: s.junctions.map((j) => (set.has(j.id) ? at(j) : j)),
    noConnects: s.noConnects.map((n) => (set.has(n.id) ? at(n) : n)),
    ...(s.notes ? { notes: s.notes.map((n) => (set.has(n.id) ? moveShape(n, dx, dy) : n)) } : {}),
    // Buses (#756), and the entries on a moved bus with it.
    ...(s.buses ? { buses: s.buses.map((b) => (set.has(b.id) ? { ...b, pts: b.pts.map(shift) } : b)) } : {}),
    ...(s.busEntries
      ? {
          busEntries: s.busEntries.map((e) =>
            set.has(e.id) || (s.buses ?? []).some((b) => set.has(b.id) && b.pts.slice(1).some((p, i) => onSegment([e.x, e.y], b.pts[i]!, p))) ? at(e) : e,
          ),
        }
      : {}),
  }));
}

/** A shape moved by (dx, dy), on the sheet's grid. */
export function moveShape<T extends Shape>(s: T, dx: number, dy: number): T {
  const m = (p: P2): P2 => [q(p[0] + dx), q(p[1] + dy)];
  if (s.kind === "line") return { ...s, pts: s.pts.map(m) };
  if (s.kind === "rect") return { ...s, x1: q(s.x1 + dx), y1: q(s.y1 + dy), x2: q(s.x2 + dx), y2: q(s.y2 + dy) };
  if (s.kind === "circle" || s.kind === "arc") return { ...s, cx: q(s.cx + dx), cy: q(s.cy + dy) };
  return { ...s, x: q(s.x + dx), y: q(s.y + dy) };
}

/** A note on a sheet (#733): text, a line, a box or a circle. Its id comes back with the design. */
export function addNote(d: ElectronicsDesign, sheet: Id, note: Shape): { design: ElectronicsDesign; id: Id } {
  const id = eid("nt");
  return { design: onSheet(d, sheet, (s) => ({ ...s, notes: [...(s.notes ?? []), { ...note, id }] })), id };
}

/** Changes a text note's words. Empty words take the note away. */
export function setNoteText(d: ElectronicsDesign, sheet: Id, id: Id, text: string): ElectronicsDesign {
  const t = text.trim();
  return onSheet(d, sheet, (s) => ({
    ...s,
    notes: (s.notes ?? []).flatMap((n) => (n.id !== id || n.kind !== "text" ? [n] : t ? [{ ...n, text: t }] : [])),
  }));
}

/** Turns the picked symbols a quarter turn anticlockwise, each about its own origin. */
export function rotateOnSheet(d: ElectronicsDesign, sheetId: Id, ids: Id[]): ElectronicsDesign {
  return changeSymbols(d, sheetId, new Set(ids), (s) => ({ ...s, rot: ((s.rot + 90) % 360) as Rot }));
}

/** Flips the picked symbols left to right. */
export function mirrorOnSheet(d: ElectronicsDesign, sheetId: Id, ids: Id[]): ElectronicsDesign {
  return changeSymbols(d, sheetId, new Set(ids), (s) => {
    const { mirror, ...rest } = s;
    // A turned part flips across the sheet's vertical, which for a quarter turn means turning it round as well.
    const rot = (s.rot === 90 || s.rot === 270 ? (s.rot + 180) % 360 : s.rot) as Rot;
    return mirror ? { ...rest, rot } : { ...rest, rot, mirror: true };
  });
}

/** Flips the picked symbols top to bottom: a flip left to right, then a half turn. */
export function flipOnSheet(d: ElectronicsDesign, sheetId: Id, ids: Id[]): ElectronicsDesign {
  return changeSymbols(mirrorOnSheet(d, sheetId, ids), sheetId, new Set(ids), (s) => ({ ...s, rot: ((s.rot + 180) % 360) as Rot }));
}

/** Deletes the picked things from a sheet. A part goes when its last symbol does. */
export function removeFromSheet(d: ElectronicsDesign, sheetId: Id, ids: Id[]): ElectronicsDesign {
  const set = new Set(ids);
  const next = onSheet(d, sheetId, (s) => ({
    ...s,
    symbols: s.symbols.filter((y) => !set.has(y.id)),
    wires: s.wires.filter((w) => !set.has(w.id)),
    labels: s.labels.filter((l) => !set.has(l.id)),
    junctions: s.junctions.filter((j) => !set.has(j.id)),
    noConnects: s.noConnects.filter((n) => !set.has(n.id)),
    ...(s.notes ? { notes: s.notes.filter((n) => !set.has(n.id)) } : {}),
    ...(s.buses ? { buses: s.buses.filter((b) => !set.has(b.id)) } : {}),
    ...(s.busEntries ? { busEntries: s.busEntries.filter((e) => !set.has(e.id)) } : {}),
  }));
  const used = new Set(next.sheets.flatMap((s) => s.symbols.map((y) => y.part)));
  return removeParts(
    onSheet(next, sheetId, tidy),
    next.parts.filter((p) => !used.has(p.id)).map((p) => p.id),
  );
}

/** Adds a run of wire through the points given, one piece per pair. */
export function addWires(d: ElectronicsDesign, sheet: Id, pts: P2[]): ElectronicsDesign {
  let next = d;
  for (let i = 0; i + 1 < pts.length; i += 1) next = addWire(next, sheet, pts[i]!, pts[i + 1]!);
  return next;
}

export function addNoConnect(d: ElectronicsDesign, sheet: Id, x: number, y: number): ElectronicsDesign {
  return onSheet(d, sheet, (s) =>
    s.noConnects.some((n) => key(n.x, n.y) === key(x, y)) ? s : { ...s, noConnects: [...s.noConnects, { id: eid("nc"), x, y }] },
  );
}

export function addJunction(d: ElectronicsDesign, sheet: Id, x: number, y: number): ElectronicsDesign {
  return onSheet(d, sheet, (s) => (s.junctions.some((n) => key(n.x, n.y) === key(x, y)) ? s : { ...s, junctions: [...s.junctions, { id: eid("jn"), x, y }] }));
}

export function renameLabel(d: ElectronicsDesign, sheet: Id, id: Id, name: string): ElectronicsDesign {
  const text = name.trim();
  if (!text) return d;
  return onSheet(d, sheet, (s) => ({ ...s, labels: s.labels.map((l) => (l.id === id ? { ...l, name: text } : l)) }));
}

/** Gives the picked net labels a flag for which way the signal goes, or takes it off (null). */
export function setLabelShape(d: ElectronicsDesign, sheet: Id, ids: Id[], shape: LabelShape | null): ElectronicsDesign {
  const set = new Set(ids);
  return onSheet(d, sheet, (s) => ({
    ...s,
    labels: s.labels.map((l) => {
      if (!set.has(l.id)) return l;
      const next = { ...l, shape: shape ?? undefined };
      if (!shape) delete next.shape;
      return next;
    }),
  }));
}

/** Every label with this name, on every sheet: the ends of a net that is joined by name rather than by a wire. */
export function labelsNamed(d: ElectronicsDesign, name: string): { sheet: Id; label: NetLabel }[] {
  return d.sheets.flatMap((s) => s.labels.filter((l) => l.name === name).map((label) => ({ sheet: s.id, label })));
}

/** Changes a part's value, package, reference, supplier numbers or whether it is fitted. */
export function changePart(d: ElectronicsDesign, id: Id, change: Partial<Pick<Part, "value" | "pkg" | "ref" | "supplier" | "fitted">>): ElectronicsDesign {
  if (change.ref !== undefined) {
    const ref = change.ref.trim();
    if (!ref || d.parts.some((p) => p.id !== id && p.ref === ref)) return d;
    change = { ...change, ref };
  }
  return { ...d, parts: d.parts.map((p) => (p.id === id ? { ...p, ...change } : p)) };
}

// ---------------------------------------------------------------- copy and paste

/** A piece of a sheet that was copied: its parts with their components, and the wires and marks picked with them. */
export interface Clip {
  defs: Record<Id, ComponentDef>;
  parts: Part[];
  symbols: SchSymbol[];
  wires: Wire[];
  labels: NetLabel[];
  junctions: Sheet["junctions"];
  noConnects: Sheet["noConnects"];
  /** Groups whose every member was copied (#766). */
  groups?: { name: string; members: Id[] }[];
  notes?: NonNullable<Sheet["notes"]>;
}

/** Copies the picked things off a sheet. Nothing picked: nothing copied. */
export function copyFromSheet(d: ElectronicsDesign, sheetId: Id, ids: Id[]): Clip | null {
  const sheet = d.sheets.find((s) => s.id === sheetId);
  const set = new Set(ids);
  const pick = <T extends { id: Id }>(list: T[]): T[] => list.filter((x) => set.has(x.id));
  if (!sheet) return null;
  const symbols = pick(sheet.symbols);
  const used = new Set(symbols.map((s) => s.part));
  const parts = d.parts.filter((p) => used.has(p.id));
  const clip: Clip = {
    defs: Object.fromEntries(parts.map((p) => [p.def, d.defs[p.def]!]).filter(([, def]) => def)),
    parts,
    symbols,
    wires: pick(sheet.wires),
    labels: pick(sheet.labels),
    junctions: pick(sheet.junctions),
    noConnects: pick(sheet.noConnects),
    notes: pick(sheet.notes ?? []),
  };
  const whole = (sheet.groups ?? []).filter((g) => g.members.every((m) => set.has(m)));
  if (whole.length) clip.groups = whole.map((g) => ({ name: g.name, members: g.members }));
  return symbols.length + clip.wires.length + clip.labels.length + clip.junctions.length + clip.noConnects.length + clip.notes!.length ? clip : null;
}

/** Where a clip's first thing sits, to paste it under the pointer. */
export function clipOrigin(c: Clip): P2 {
  const s = c.symbols[0] ?? c.labels[0] ?? c.junctions[0] ?? c.noConnects[0];
  if (s) return [s.x, s.y];
  if (c.wires[0]) return c.wires[0].a;
  const n = c.notes?.[0];
  if (!n) return [0, 0];
  return n.kind === "line" ? n.pts[0]! : n.kind === "rect" ? [n.x1, n.y1] : n.kind === "circle" || n.kind === "arc" ? [n.cx, n.cy] : [n.x, n.y];
}

/** Pastes a clip, moved by (dx, dy). Parts get fresh references (R4 becomes R5); the ids of what was added come back. */
export function pasteOnSheet(d: ElectronicsDesign, sheetId: Id, clip: Clip, dx: number, dy: number): { design: ElectronicsDesign; ids: Id[] } {
  if (!d.sheets.some((s) => s.id === sheetId)) return { design: d, ids: [] };
  const at = <T extends { x: number; y: number }>(o: T, prefix: string): T & { id: Id } => ({ ...o, id: eid(prefix), x: q(o.x + dx), y: q(o.y + dy) });
  const move = (p: P2): P2 => [q(p[0] + dx), q(p[1] + dy)];
  const defs = { ...d.defs };
  const parts = [...d.parts];
  const partId = new Map<Id, Id>();
  for (const p of clip.parts) {
    const def = clip.defs[p.def];
    if (!def) continue;
    defs[p.def] ??= def;
    const id = eid("pt");
    partId.set(p.id, id);
    parts.push({ ...p, id, ref: nextRef({ ...d, parts }, def.prefix) });
  }
  const newId = new Map<Id, Id>();
  const fresh = <T extends { id: Id }>(o: T, n: T): T => (newId.set(o.id, n.id), n);
  const symbols = clip.symbols.filter((s) => partId.has(s.part)).map((s) => fresh(s, { ...at(s, "sy"), part: partId.get(s.part)! }));
  const wires = clip.wires.map((w) => fresh(w, { id: eid("w"), a: move(w.a), b: move(w.b) }));
  const labels = clip.labels.map((l) => fresh(l, at(l, "lb")));
  const junctions = clip.junctions.map((j) => fresh(j, at(j, "jn")));
  const noConnects = clip.noConnects.map((n) => fresh(n, at(n, "nc")));
  const groups = (clip.groups ?? [])
    .map((g) => ({ id: eid("gr"), name: g.name, members: g.members.flatMap((m) => (newId.has(m) ? [newId.get(m)!] : [])) }))
    .filter((g) => g.members.length);
  const notes = (clip.notes ?? []).map((n) => ({ ...moveShape(n, dx, dy), id: eid("nt") }));
  const design = onSheet({ ...d, defs, parts }, sheetId, (s) => ({
    ...s,
    symbols: [...s.symbols, ...symbols],
    wires: [...s.wires, ...wires],
    labels: [...s.labels, ...labels],
    junctions: [...s.junctions, ...junctions],
    noConnects: [...s.noConnects, ...noConnects],
    ...(groups.length ? { groups: [...(s.groups ?? []), ...groups] } : {}),
    ...(notes.length || s.notes ? { notes: [...(s.notes ?? []), ...notes] } : {}),
  }));
  return { design, ids: [...symbols, ...wires, ...labels, ...junctions, ...noConnects, ...notes].map((x) => x.id) };
}

/**
 * Numbers every part again by where it sits: sheet by sheet, top to bottom, then left to right, so R1 is the first
 * resistor you come to. The board's parts are the same parts, so their names follow.
 */
export function renumber(d: ElectronicsDesign): ElectronicsDesign {
  const order = new Map<Id, number>();
  let n = 0;
  for (const sheet of d.sheets) for (const s of [...sheet.symbols].sort((a, b) => b.y - a.y || a.x - b.x)) if (!order.has(s.part)) order.set(s.part, (n += 1));
  const next = new Map<string, number>();
  const ref = new Map<Id, string>();
  for (const p of [...d.parts].sort((a, b) => (order.get(a.id) ?? Infinity) - (order.get(b.id) ?? Infinity))) {
    const prefix = d.defs[p.def]?.prefix ?? p.ref.replace(/\d+$/, "");
    const k = (next.get(prefix) ?? 0) + 1;
    next.set(prefix, k);
    ref.set(p.id, `${prefix}${k}`);
  }
  if (d.parts.every((p) => ref.get(p.id) === p.ref)) return d;
  return {
    ...d,
    parts: d.parts.map((p) => ({ ...p, ref: ref.get(p.id) ?? p.ref })),
    ...(d.board ? { board: { ...d.board, placements: d.board.placements.map((p) => (ref.has(p.part) ? { ...p, ref: ref.get(p.part)! } : p)) } } : {}),
  };
}

const MULT: Record<string, string> = { p: "p", n: "n", u: "µ", µ: "µ", m: "m", r: "", k: "k", K: "k", M: "M", G: "G" };
const UNIT: Record<string, string> = { R: "Ω", C: "F", L: "H" };

/**
 * Reads engineering shorthand for a resistor, capacitor or coil and writes it with its unit: "4k7" is "4.7 kΩ",
 * "100n" is "100 nF", "2R2" is "2.2 Ω". Anything it does not recognise is left as typed.
 */
export function tidyValue(text: string, prefix: string): string {
  const unit = UNIT[prefix];
  const t = text.trim();
  if (!unit) return t;
  const m = /^(\d+)(?:([.,])(\d+))?\s*([pnuµmrRkKMG]?)(\d*)\s*(?:Ω|ohms?|F|H)?$/.exec(t);
  if (!m || (m[3] && m[5])) return t;
  const [, whole, , frac, letter = "", after] = m;
  const mult = letter === "R" ? "" : (MULT[letter] ?? "");
  // A bare number is ohms on a resistor; on a capacitor or coil it could be anything, so it stays as typed.
  if (!letter && unit !== "Ω") return t;
  const digits = frac ?? after;
  const number = digits ? `${whole}.${digits}` : whole!;
  return `${Number(number)} ${mult}${unit}`;
}

// ---------------------------------------------------------------- the board

const onBoard = (d: ElectronicsDesign, change: (b: Board) => Board): ElectronicsDesign => (d.board ? { ...d, board: change(d.board) } : d);

/** Whether a shape is the box drawn round one of these texts: its id is the text's with "-box" after it (#1084). */
const boxed = (texts: Set<Id>, id: Id): boolean => id.endsWith("-box") && texts.has(id.slice(0, -4));

/**
 * Moves parts (by part id), tracks, vias, holes and text on the board. Locked parts stay put. Tracks and vias that run
 * only between the moved parts go with them.
 */
export function moveOnBoard(d: ElectronicsDesign, ids: Id[], dx: number, dy: number): ElectronicsDesign {
  if (!dx && !dy) return d;
  const set = new Set(ids);
  // Parts take the tracks that run only between their own pads with them (#1087), so a routed piece moves whole.
  const moving = d.board?.placements.filter((p) => set.has(p.part) && !p.locked).map((p) => p.part) ?? [];
  if (moving.length) for (const id of insideCopper(d, moving)) set.add(id);
  const at = <T extends { x: number; y: number }>(o: T): T => ({ ...o, x: q(o.x + dx), y: q(o.y + dy) });
  return onBoard(d, (b) => ({
    ...b,
    placements: b.placements.map((p) => (set.has(p.part) && !p.locked ? at(p) : p)),
    tracks: b.tracks.map((t) => (set.has(t.id) ? { ...t, pts: t.pts.map((p) => [q(p[0] + dx), q(p[1] + dy)] as P2) } : t)),
    vias: b.vias.map((v) => (set.has(v.id) ? at(v) : v)),
    holes: b.holes.map((h) => (set.has(h.id) && !h.locked ? at(h) : h)),
    ...(b.marks ? { marks: b.marks.map((m) => (set.has(m.id) ? at(m) : m)) } : {}),
    texts: b.texts.map((t) => (set.has(t.id) ? at(t) : t)),
    // A text's box (#1084) goes with it.
    shapes: b.shapes.map((x) => (x.kind === "rect" && boxed(set, x.id) ? { ...x, x1: q(x.x1 + dx), y1: q(x.y1 + dy), x2: q(x.x2 + dx), y2: q(x.y2 + dy) } : x)),
    ...(b.pictures ? { pictures: b.pictures.map((p) => (set.has(p.id) ? at(p) : p)) } : {}),
    pours: b.pours.map((o) => (set.has(o.id) ? { ...o, outline: o.outline.map((p) => [q(p[0] + dx), q(p[1] + dy)] as P2) } : o)),
    keepouts: b.keepouts.map((k) => (set.has(k.id) ? { ...k, outline: k.outline.map((p) => [q(p[0] + dx), q(p[1] + dy)] as P2) } : k)),
    ...(b.notes
      ? {
          notes: b.notes.map((n) => {
            if (!set.has(n.id)) return n;
            const m = (p: P2): P2 => [q(p[0] + dx), q(p[1] + dy)];
            return n.kind === "text" ? at(n) : n.kind === "line" ? { ...n, pts: n.pts.map(m) } : { ...n, a: m(n.a), b: m(n.b) };
          }),
        }
      : {}),
  }));
}

/** Turns parts on the board by `by` degrees, each about its own origin. */
export function rotateOnBoard(d: ElectronicsDesign, ids: Id[], by = 90): ElectronicsDesign {
  const set = new Set(ids);
  return onBoard(d, (b) => {
    const turning = b.placements.filter((p) => set.has(p.part) && !p.locked);
    // Several parts turn as one, round their middle, so a group keeps its shape (#774).
    const mid: P2 | null =
      turning.length > 1
        ? [
            (Math.min(...turning.map((p) => p.x)) + Math.max(...turning.map((p) => p.x))) / 2,
            (Math.min(...turning.map((p) => p.y)) + Math.max(...turning.map((p) => p.y))) / 2,
          ]
        : null;
    const a = (by * Math.PI) / 180;
    const [c, s] = [Math.cos(a), Math.sin(a)];
    const r2 = (n: number) => Math.round(n * 100) / 100;
    return {
      ...b,
      placements: b.placements.map((p) => {
        if (!set.has(p.part) || p.locked) return p;
        const rot = (((p.rot + by) % 360) + 360) % 360;
        if (!mid) return { ...p, rot };
        const [dx, dy] = [p.x - mid[0], p.y - mid[1]];
        return { ...p, rot, x: r2(mid[0] + dx * c - dy * s), y: r2(mid[1] + dx * s + dy * c) };
      }),
    };
  });
}

/** Moves parts to the other side of the board. */
export function flipOnBoard(d: ElectronicsDesign, ids: Id[]): ElectronicsDesign {
  const set = new Set(ids);
  return onBoard(d, (b) => ({
    ...b,
    placements: b.placements.map((p) => (set.has(p.part) && !p.locked ? { ...p, side: p.side === "top" ? "bottom" : "top" } : p)),
  }));
}

/** Deletes tracks, vias, holes, text and notes. Parts are removed on the schematic, not here. */
export function removeFromBoard(d: ElectronicsDesign, ids: Id[]): ElectronicsDesign {
  const set = new Set(ids);
  return onBoard(d, (b) => ({
    ...b,
    tracks: b.tracks.filter((t) => !set.has(t.id)),
    vias: b.vias.filter((v) => !set.has(v.id)),
    // A hole a board standard holds (#954) stays until the standard is unlocked.
    holes: b.holes.filter((h) => !set.has(h.id) || h.locked),
    ...(b.marks ? { marks: b.marks.filter((m) => !set.has(m.id)) } : {}),
    texts: b.texts.filter((t) => !set.has(t.id)),
    shapes: b.shapes.filter((x) => !boxed(set, x.id)),
    ...(b.pictures ? { pictures: b.pictures.filter((p) => !set.has(p.id)) } : {}),
    pours: b.pours.filter((p) => !set.has(p.id)),
    ...(b.notes ? { notes: b.notes.filter((n) => !set.has(n.id)) } : {}),
  }));
}
