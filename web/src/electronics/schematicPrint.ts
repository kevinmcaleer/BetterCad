import {
  GRID,
  boxPins,
  boxRect,
  entryEnd,
  localName,
  netAt,
  netlist,
  pinDirOnSheet,
  placeOnSheet,
  turn,
  type ElectronicsDesign,
  type P2,
  type SchSymbol,
  type Shape,
  type Sheet,
  type SymbolDef,
} from "@bettercad/electronics";
import { foldedAway, placedBox, shownName, unitOf } from "@bettercad/electronics/groups";
import { newSheet, type SheetSize, type TitleBlock } from "@bettercad/kernel/drawing";
import { COLOURS } from "@bettercad/ui";
import type { ViewCurve } from "@bettercad/kernel/view";
import { placed, sheetScene, type Fill, type Label, type Scene, type Stroke } from "../drawing/export/scene";
import { TEXT, sheetLayout, sizeName, type TitleCell } from "../drawing/layout";
import { teePoints } from "./drawSchematic";
import { groupOutlines } from "./hit";
import { sheetBox } from "./SchematicCanvas";

/**
 * A schematic on paper (#635, made readable in #1005): the drawing workspace's frame with a schematic's own title
 * block, and the diagram drawn as the screen draws it, in its colours or in black. A sheet too big to read on one
 * page is cut along the gaps between its blocks into pages that each are.
 */

interface Box {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export interface SchematicPage {
  size: SheetSize;
  title: TitleBlock;
  /** This page's number and how many the file has, for the title block. */
  index?: number;
  count?: number;
  /** In the screen's colours (the default), or black on white. */
  colour?: boolean;
  /** The part of the sheet this page shows, from `schematicPages`; left out, all of it. */
  region?: Box;
  /** What this page shows ("Power and Charger"), for its heading and the title block. */
  name?: string;
  /** At most this scale: the one the sheet's other pages print at. */
  scale?: number;
  /** Every page of this sheet's part, which page of them this is, and the first one's number, for the flags. */
  regions?: Box[];
  at?: number;
  first?: number;
}

/** A page of a sheet: its paper, the part of the sheet it shows, and what that is. */
export interface PagePlan {
  size: SheetSize;
  region?: Box;
  /** The scale every page of the sheet shares. */
  scale?: number;
  name?: string;
}

/** The paper a schematic prints on: the smallest that reads, or one size, cut into pages when it must be. */
export type SchematicPaper = "fit" | SheetSize;

/**
 * How big a sheet's drawing may print, against its own millimetres: text drawn 1.27 mm high on the sheet must print
 * at least as big as KiCad prints it at full size (MIN) to be read, and a small circuit grows to fill the page up to
 * twice full size (MAX).
 */
export const MIN_SCALE = 0.9;
const MAX_SCALE = 2;

const DIRS: Record<number, P2> = { 0: [1, 0], 90: [0, 1], 180: [-1, 0], 270: [0, -1] };
const RAD = Math.PI / 180;
/** The schematic title block: 150 mm wide, three rows. */
const BLOCK = { w: 150, rows: [10, 14, 10] } as const;
/** Room for a page's heading over its drawing, mm. */
const HEADING = 9;
const empty = (): Box => ({ x1: Infinity, y1: Infinity, x2: -Infinity, y2: -Infinity });
const growBox = (b: Box, p: P2, r = 0) => {
  b.x1 = Math.min(b.x1, p[0] - r);
  b.y1 = Math.min(b.y1, p[1] - r);
  b.x2 = Math.max(b.x2, p[0] + r);
  b.y2 = Math.max(b.y2, p[1] + r);
  return b;
};
const inside = (b: Box, p: P2) => p[0] >= b.x1 - 1e-6 && p[0] <= b.x2 + 1e-6 && p[1] >= b.y1 - 1e-6 && p[1] <= b.y2 + 1e-6;
/** A text's width, roughly, in the font's sizes. */
const textWidth = (t: string, size: number) => t.length * size * 0.6;

/** The colours the paper uses: the light theme's, as the schematic looks on a white screen; or none, which is black. */
function palette(colour: boolean) {
  const c = COLOURS.light;
  return colour
    ? { wire: c["ec-wire"], symbol: c["ec-symbol"], body: c["ec-symbol-fill"], ink: c.ink, muted: c.muted }
    : { wire: undefined, symbol: undefined, body: undefined, ink: undefined, muted: undefined };
}

/**
 * The diagram in the sheet's own millimetres, y up, before it goes on paper: lines with their width at full size,
 * text with its size at full size, and dots. Each page cuts its part out and scales it.
 */
interface Art {
  strokes: Stroke[];
  labels: Label[];
  fills: Fill[];
  /** Which strokes are wires and buses, which a page cut leaves as a flag: the net each is on. */
  nets: Map<Stroke, string>;
}

function drawSheet(d: ElectronicsDesign, whole: Sheet, colour: boolean): Art {
  const ink = palette(colour);
  // Folded blocks print folded (#775): their box and points, not what is inside.
  const away = foldedAway(whole);
  const sheet: Sheet = away.size
    ? {
        ...whole,
        symbols: whole.symbols.filter((x) => !away.has(x.id)),
        wires: whole.wires.filter((x) => !away.has(x.id)),
        labels: whole.labels.filter((x) => !away.has(x.id)),
        junctions: whole.junctions.filter((x) => !away.has(x.id)),
        noConnects: whole.noConnects.filter((x) => !away.has(x.id)),
        ...(whole.notes ? { notes: whole.notes.filter((x) => !away.has(x.id)) } : {}),
        ...(whole.buses ? { buses: whole.buses.filter((x) => !away.has(x.id)) } : {}),
        ...(whole.busEntries ? { busEntries: whole.busEntries.filter((x) => !away.has(x.id)) } : {}),
      }
    : whole;
  const strokes: Stroke[] = [];
  const labels: Label[] = [];
  const fills: Fill[] = [];
  const nets = new Map<Stroke, string>();
  const nl = netlist(d);
  const line = (pts: P2[], width: number, colour?: string): Stroke => {
    const s: Stroke = {
      layer: "visible",
      width,
      curve: pts.length === 2 ? { kind: "line", a: pts[0]!, b: pts[1]! } : { kind: "poly", pts },
      ...(colour ? { colour } : {}),
    };
    strokes.push(s);
    return s;
  };
  const disc = (c: P2, r: number, colour?: string) =>
    fills.push({
      layer: "visible",
      pts: Array.from({ length: 16 }, (_, i): P2 => [c[0] + r * Math.cos((i * Math.PI) / 8), c[1] + r * Math.sin((i * Math.PI) / 8)]),
      ...(colour ? { colour } : {}),
    });
  const text = (t: string, at: P2, size: number, anchor: Label["anchor"], baseline: Label["baseline"] = "central", colour?: string, quarter = false) =>
    t && labels.push({ layer: "visible", at, size, anchor, baseline, text: t, ...(quarter ? { turn: Math.PI / 2 } : {}), ...(colour ? { colour } : {}) });

  /** A shape drawn as it is placed: a symbol's own, or a note on the sheet (#733). */
  const shapeOut = (sh: Shape, place: (p: P2) => P2, rot: number, mirror: boolean, stroke?: string, textInk?: string) => {
    // The paper-coloured inside of a body, as the screen fills it.
    const body = (pts: P2[]) => "fill" in sh && sh.fill === true && ink.body && fills.push({ layer: "visible", pts, colour: ink.body, under: true });
    if (sh.kind === "line") {
      const pts = sh.pts.map(place);
      if (sh.fill === "solid") fills.push({ layer: "visible", pts, ...(stroke ? { colour: stroke } : {}) });
      body(pts);
      line(sh.fill ? [...pts, pts[0]!] : pts, sh.width ?? 0.15, stroke);
    } else if (sh.kind === "rect") {
      const pts = ([[sh.x1, sh.y1], [sh.x2, sh.y1], [sh.x2, sh.y2], [sh.x1, sh.y2], [sh.x1, sh.y1]] as P2[]).map(place); // prettier-ignore
      if (sh.fill === "solid") fills.push({ layer: "visible", pts, ...(stroke ? { colour: stroke } : {}) });
      body(pts);
      line(pts, sh.width ?? 0.25, stroke);
    } else if (sh.kind === "circle") {
      const c = place([sh.cx, sh.cy]);
      if (sh.fill === "solid") disc(c, sh.r, stroke);
      else if (sh.fill === true && ink.body) {
        disc(c, sh.r, ink.body);
        fills[fills.length - 1]!.under = true;
      }
      strokes.push({ layer: "visible", width: sh.width ?? 0.15, curve: { kind: "circle", c, r: sh.r }, ...(stroke ? { colour: stroke } : {}) });
    } else if (sh.kind === "arc") {
      // Mirroring swaps the ends and the way round; turning adds to both.
      const a0 = (mirror ? 180 - sh.a1 : sh.a0) + rot;
      const a1 = (mirror ? 180 - sh.a0 : sh.a1) + rot;
      strokes.push({
        layer: "visible",
        width: sh.width ?? 0.15,
        curve: { kind: "arc", c: place([sh.cx, sh.cy]), r: sh.r, from: a0 * RAD, to: a1 * RAD },
        ...(stroke ? { colour: stroke } : {}),
      });
    } else
      sh.text
        .split("\n")
        .forEach((row, i) =>
          text(
            row,
            place([sh.x, sh.y - i * sh.size * 1.4]),
            sh.size,
            sh.align === "centre" ? "middle" : sh.align === "right" ? "end" : "start",
            "central",
            textInk,
          ),
        );
  };

  const symbol = (def: SymbolDef, at: SchSymbol, ref: string, value: string) => {
    const place = (p: P2) => placeOnSheet(p, at);
    const stroke = def.power ? ink.wire : ink.symbol;
    for (const sh of def.shapes) {
      if (sh.unit !== undefined && def.units > 1 && sh.unit !== at.unit) continue;
      shapeOut(sh, place, at.rot, !!at.mirror, stroke, ink.ink);
    }
    for (const pin of def.pins) {
      if ((pin.unit !== undefined && def.units > 1 && pin.unit !== at.unit) || pin.hidden) continue;
      const a = placeOnSheet([pin.x, pin.y], at);
      const dir = DIRS[pinDirOnSheet(pin, at)]!;
      const b: P2 = [a[0] + dir[0] * pin.length, a[1] + dir[1] * pin.length];
      if (pin.length > 0) line([a, b], 0.15, stroke);
      if (def.power) continue;
      // As on screen: the name inside the body past the pin, the number over the pin's line, both upright.
      const up = dir[0] === 0;
      const along = up ? dir[1] : dir[0];
      if (pin.name && pin.name !== pin.number && pin.name !== "~")
        text(pin.name, up ? [b[0], b[1] + along * 0.4] : [b[0] + along * 0.4, b[1]], 1.1, along > 0 ? "start" : "end", "central", ink.ink, up);
      if (pin.length > 0)
        text(pin.number, up ? [b[0] - 0.25, (a[1] + b[1]) / 2] : [(a[0] + b[0]) / 2, b[1] + 0.25], 0.95, "middle", "alphabetic", ink.muted, up);
    }
    const beside = (t: string, where: P2, colour?: string) => {
      const off = turn(where, at.rot);
      text(t, place(where), 1.27, def.power ? "middle" : (at.mirror ? -off[0] : off[0]) < -0.01 ? "end" : "start", "central", colour);
    };
    if (!def.power) beside(ref, def.refAt ?? [GRID, GRID], ink.symbol);
    beside(value, def.valueAt ?? [GRID, -GRID], def.power ? ink.wire : ink.ink);
  };

  // Group outlines (#766): a thin box with the group's name on its top edge.
  const outlines = groupOutlines(d, whole);
  for (const o of outlines) {
    const { x1, y1, x2, y2 } = o.box;
    line([[x1, y1], [x2, y1], [x2, y2], [x1, y2], [x1, y1]], 0.15, ink.muted); // prettier-ignore
    text(o.name, [x1 + 0.8, y2 + 0.5], 1.5, "start", "alphabetic", ink.muted);
    if (sheet.groups?.find((g) => g.id === o.id)?.folded) {
      const g = sheet.groups.find((x) => x.id === o.id)!;
      const n = new Set(whole.symbols.filter((y) => g.members.includes(y.id)).map((y) => y.part)).size;
      text(`${n} ${n === 1 ? "part" : "parts"} inside`, [(x1 + x2) / 2, (y1 + y2) / 2], 1.27, "middle", "central", ink.muted);
    }
  }
  for (const w of sheet.wires) {
    const s = line([w.a, w.b], 0.2, ink.wire);
    const net = netAt(nl, whole.id, w.a) ?? netAt(nl, whole.id, w.b);
    if (net) nets.set(s, shownName(localName(net, sheet)));
  }
  // Buses (#756): a heavier line, named over its start, and their slanted entries.
  for (const b of sheet.buses ?? []) {
    nets.set(line(b.pts, 0.6, ink.wire), "Bus");
    text(b.name, [b.pts[0]![0] + 0.5, b.pts[0]![1] + 0.6], 1.27, "start", "alphabetic", ink.wire);
  }
  for (const e of sheet.busEntries ?? []) line([[e.x, e.y], entryEnd(e)], 0.2, ink.wire);
  // Sheets placed as boxes (#757): the box, its sheet's name, and its pins.
  for (const box of sheet.boxes ?? []) {
    const child = d.sheets.find((x) => x.id === box.sheet);
    const { x1, y1, x2, y2 } = boxRect(d, box);
    line([[x1, y1], [x2, y1], [x2, y2], [x1, y2], [x1, y1]], 0.3, ink.symbol); // prettier-ignore
    text(child ? `${child.name}${child.use ? ` · ${child.use.prefix}` : ""}` : "Missing sheet", [x1, y2 + 0.6], 1.27, "start", "alphabetic", ink.symbol);
    for (const pin of boxPins(d, box)) {
      disc(pin.at, 0.25, ink.wire);
      text(pin.name, [pin.at[0] + (pin.side === "left" ? 0.6 : -0.6), pin.at[1]], 1.1, pin.side === "left" ? "start" : "end", "central", ink.ink);
    }
  }
  for (const p of teePoints(sheet)) disc(p, 0.45, ink.wire);
  for (const j of sheet.junctions) disc([j.x, j.y], 0.45, ink.wire);
  const parts = new Map(d.parts.map((p) => [p.id, p]));
  for (const y of sheet.symbols) {
    const part = parts.get(y.part);
    const def = part && d.defs[part.def];
    if (part && def) symbol(def.symbol, y, part.ref, part.value);
  }
  // Inside a block, labels print without its tag, and its points as a diamond with the name inside the outline (#767).
  const tagOf = new Map<string, string>();
  const points = new Map<string, { name: string; side: "start" | "end" | "middle"; dy: number }>();
  for (const o of outlines) {
    const g = sheet.groups?.find((x) => x.id === o.id)?.block;
    if (!g) continue;
    for (const m of sheet.groups!.find((x) => x.id === o.id)!.members) tagOf.set(m, g.tag);
    for (const p of g.points) {
      const l = sheet.labels.find((x) => x.id === p.label);
      if (l)
        points.set(l.id, {
          name: p.volts ? `${p.name} · ${p.volts}` : p.name,
          side: Math.abs(l.x - o.box.x1) < 0.01 ? "start" : Math.abs(l.x - o.box.x2) < 0.01 ? "end" : "middle",
          dy: Math.abs(l.y - o.box.y2) < 0.01 ? -1.6 : 1.6,
        });
    }
  }
  for (const l of sheet.labels) {
    const point = points.get(l.id);
    if (point) {
      const r = 0.6;
      line([[l.x - r, l.y], [l.x, l.y + r], [l.x + r, l.y], [l.x, l.y - r], [l.x - r, l.y]], 0.15, ink.wire); // prettier-ignore
      const dx = point.side === "start" ? 1.2 : point.side === "end" ? -1.2 : 0;
      text(point.name, [l.x + dx, l.y + (point.side === "middle" ? point.dy : 0)], 1.2, point.side, "central", ink.ink);
      continue;
    }
    const name = shownName(localName(l.name, sheet), tagOf.get(l.id));
    if (l.rot === 180) text(name, [l.x - 0.3, l.y + 0.3], 1.27, "end", "alphabetic", ink.wire);
    else text(name, [l.x + 0.3, l.y + 0.3], 1.27, "start", "alphabetic", ink.wire);
    disc([l.x, l.y], 0.25, ink.wire);
  }
  for (const n of sheet.noConnects) {
    line([[n.x - 0.6, n.y - 0.6], [n.x + 0.6, n.y + 0.6]], 0.15, ink.symbol); // prettier-ignore
    line([[n.x - 0.6, n.y + 0.6], [n.x + 0.6, n.y - 0.6]], 0.15, ink.symbol); // prettier-ignore
  }
  for (const note of sheet.notes ?? []) shapeOut(note, (p) => p, 0, false, ink.ink, ink.ink);
  return { strokes, labels, fills, nets };
}

/** The room a page's drawing has, mm: above the title block, under the heading when it has one. */
function roomOf(size: SheetSize, heading: boolean) {
  const blank = sheetLayout(newSheet("", { size, landscape: true }));
  const h = BLOCK.rows.reduce((a, b) => a + b, 0);
  const top = heading ? HEADING : 0;
  return { x: blank.frame.x + 6, w: blank.frame.w - 12, y: blank.frame.y + 6 + top, h: blank.frame.h - h - 12 - top, frame: blank.frame };
}

/** The scale a part of a sheet prints at on a size of paper. */
const fitOf = (b: Box, room: { w: number; h: number }) => Math.min(room.w / Math.max(b.x2 - b.x1, 1), room.h / Math.max(b.y2 - b.y1, 1), MAX_SCALE);

/** What on a sheet must not be cut: each block, each loose part, each label's words, each short wire. */
function pieces(d: ElectronicsDesign, sheet: Sheet): Box[] {
  const out: Box[] = [];
  const outlines = groupOutlines(d, sheet);
  for (const o of outlines) out.push({ ...o.box, y2: o.box.y2 + 2.5 });
  const inGroup = new Set((sheet.groups ?? []).flatMap((g) => g.members));
  const parts = new Map(d.parts.map((p) => [p.id, p]));
  for (const s of sheet.symbols) {
    if (inGroup.has(s.id)) continue;
    const def = d.defs[parts.get(s.part)?.def ?? ""];
    if (!def) continue;
    const b = placedBox(unitOf(def.symbol, s.unit), s);
    out.push({ x1: b.x1 - 2, y1: b.y1 - 2, x2: b.x2 + 2, y2: b.y2 + 2 });
  }
  for (const l of sheet.labels) {
    if (inGroup.has(l.id)) continue;
    const w = textWidth(l.name, 1.27) + 1;
    out.push(l.rot === 180 ? { x1: l.x - w, y1: l.y - 1, x2: l.x, y2: l.y + 2 } : { x1: l.x, y1: l.y - 1, x2: l.x + w, y2: l.y + 2 });
  }
  // A short wire belongs with what it joins; a long one may be cut, and gets a flag at each end of the cut.
  for (const w of sheet.wires)
    if (!inGroup.has(w.id) && Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]) <= 6 * GRID) out.push(growBox(growBox(empty(), w.a, 0.5), w.b, 0.5));
  for (const n of sheet.notes ?? []) {
    const nb = n.kind === "text" ? { x1: n.x, y1: n.y - n.size, x2: n.x + textWidth(n.text, n.size), y2: n.y + n.size } : undefined;
    if (nb) out.push(nb);
  }
  return out;
}

/**
 * Cuts a sheet into pages that each print at a size you can read (#1005): straight cuts through the gaps between
 * blocks, the longer way first, until each part fits its page at `MIN_SCALE`. A part that cannot be cut prints
 * smaller on a page of its own.
 */
function cut(all: Box[], bounds: Box, room: { w: number; h: number }): Box[] {
  const tight = all.reduce((b, p) => growBox(growBox(b, [p.x1, p.y1]), [p.x2, p.y2]), empty());
  if (!all.length || fitOf(tight, room) >= MIN_SCALE) return [bounds];
  /** Where a straight cut can go along one way: the middles of the gaps between the pieces. */
  const gaps = (lo: (b: Box) => number, hi: (b: Box) => number): [number, number][] => {
    const spans = all.map((b) => [lo(b), hi(b)] as const).sort((a, b) => a[0] - b[0]);
    const out: [number, number][] = [];
    let end = spans[0]![1];
    for (const [a, b] of spans.slice(1)) {
      if (a > end + 0.5) out.push([(a + end) / 2, a - end]);
      end = Math.max(end, b);
    }
    return out;
  };
  // How many pages a part would take at the least, to compare cuts.
  const need = (b: Box) => Math.ceil((b.x2 - b.x1) / (room.w / MIN_SCALE)) * Math.ceil((b.y2 - b.y1) / (room.h / MIN_SCALE));
  const tries: { score: number; gap: number; sides: [Box[], Box, Box[], Box] }[] = [];
  for (const [x, gap] of gaps(
    (b) => b.x1,
    (b) => b.x2,
  )) {
    const l = all.filter((b) => b.x2 <= x);
    const r = all.filter((b) => b.x1 >= x);
    tries.push({ score: 0, gap, sides: [l, { ...bounds, x2: x }, r, { ...bounds, x1: x }] });
  }
  for (const [y, gap] of gaps(
    (b) => b.y1,
    (b) => b.y2,
  )) {
    const lo = all.filter((b) => b.y2 <= y);
    const hi = all.filter((b) => b.y1 >= y);
    // The top first, as the page is read.
    tries.push({ score: 0, gap, sides: [hi, { ...bounds, y1: y }, lo, { ...bounds, y2: y }] });
  }
  if (!tries.length) return [bounds];
  const boxOf = (bs: Box[]) => bs.reduce((b, p) => growBox(growBox(b, [p.x1, p.y1]), [p.x2, p.y2]), empty());
  for (const t of tries) {
    const [a, b] = [boxOf(t.sides[0]), boxOf(t.sides[2])];
    // Fewest pages, then through the widest gap, as a person would part the blocks, then the most even cut.
    const balance = Math.abs((a.x2 - a.x1) * (a.y2 - a.y1) - (b.x2 - b.x1) * (b.y2 - b.y1)) / Math.max(1, (tight.x2 - tight.x1) * (tight.y2 - tight.y1));
    t.score = 10 * (need(a) + need(b)) - Math.min(t.gap, 40) / 10 + balance;
  }
  const best = tries.sort((a, b) => a.score - b.score)[0]!;
  return [...cut(best.sides[0], best.sides[1], room), ...cut(best.sides[2], best.sides[3], room)];
}

/**
 * Rows first, then columns, as a sheet is read: runs of blocks from the top down, each as tall as a page can show, cut
 * where there is a gap right across; then each row the same way from left to right. What still does not fit is cut
 * wherever it can be (`cut`).
 */
function bands(all: Box[], bounds: Box, room: { w: number; h: number }): Box[] {
  const runs = (items: Box[], lo: (b: Box) => number, hi: (b: Box) => number, most: number, down: boolean): { items: Box[]; from: number; to: number }[] => {
    const sorted = [...items].sort((a, b) => (down ? hi(b) - hi(a) : lo(a) - lo(b)));
    const out: { items: Box[]; from: number; to: number }[] = [];
    let cur: Box[] = [];
    let start = 0;
    let edge = 0;
    for (const b of sorted) {
      const [near, far] = down ? [hi(b), lo(b)] : [lo(b), hi(b)];
      if (cur.length && (down ? near < edge : near > edge) && Math.abs(far - start) > most) {
        out.push({ items: cur, from: start, to: edge });
        cur = [];
      }
      if (!cur.length) start = edge = near;
      cur.push(b);
      edge = down ? Math.min(edge, far) : Math.max(edge, far);
    }
    if (cur.length) out.push({ items: cur, from: start, to: edge });
    return out;
  };
  const rows = runs(
    all,
    (b) => b.y1,
    (b) => b.y2,
    room.h / MIN_SCALE,
    true,
  );
  const out: Box[] = [];
  rows.forEach((row, i) => {
    const top = i ? (rows[i - 1]!.to + row.from) / 2 : bounds.y2;
    const bottom = i + 1 < rows.length ? (row.to + rows[i + 1]!.from) / 2 : bounds.y1;
    const cols = runs(
      row.items,
      (b) => b.x1,
      (b) => b.x2,
      room.w / MIN_SCALE,
      false,
    );
    cols.forEach((col, j) => {
      const left = j ? (cols[j - 1]!.to + col.from) / 2 : bounds.x1;
      const right = j + 1 < cols.length ? (col.to + cols[j + 1]!.from) / 2 : bounds.x2;
      out.push(...cut(col.items, { x1: left, y1: bottom, x2: right, y2: top }, room));
    });
  });
  return out;
}

/**
 * The cut parts made as small as what they hold (so a bus running on past the last block does not stretch a page),
 * then joined again two at a time wherever the two still read on one page and hold nothing of a third.
 */
function merged(regions: Box[], all: Box[], room: { w: number; h: number }): Box[] {
  const within = (r: Box, b: Box) => inside(r, [(b.x1 + b.x2) / 2, (b.y1 + b.y2) / 2]);
  const hull = (bs: Box[]) => bs.reduce((b, p) => growBox(growBox(b, [p.x1, p.y1]), [p.x2, p.y2]), empty());
  const M = 3 * GRID;
  let parts = regions
    .map((r) => {
      const held = all.filter((b) => within(r, b));
      const h = hull(held);
      return { held, box: { x1: Math.max(r.x1, h.x1 - M), y1: Math.max(r.y1, h.y1 - M), x2: Math.min(r.x2, h.x2 + M), y2: Math.min(r.y2, h.y2 + M) } };
    })
    .filter((p) => p.held.length);
  for (let joined = true; joined;) {
    joined = false;
    let best: { i: number; j: number; area: number; box: Box } | undefined;
    for (let i = 0; i < parts.length; i += 1)
      for (let j = i + 1; j < parts.length; j += 1) {
        const box = hull([parts[i]!.box, parts[j]!.box]);
        if (fitOf(hull([...parts[i]!.held, ...parts[j]!.held]), room) < MIN_SCALE) continue;
        if (parts.some((p, k) => k !== i && k !== j && p.held.some((b) => within(box, b)))) continue;
        const area = (box.x2 - box.x1) * (box.y2 - box.y1);
        if (!best || area < best.area) best = { i, j, area, box };
      }
    if (best) {
      const { i, j, box } = best;
      parts = [...parts.filter((_, k) => k !== i && k !== j), { held: [...parts[i]!.held, ...parts[j]!.held], box }];
      joined = true;
    }
  }
  // Top to bottom, then left to right, as the sheet is read.
  return parts.map((p) => p.box).sort((a, b) => (Math.abs(b.y2 - a.y2) > 20 ? b.y2 - a.y2 : a.x1 - b.x1));
}

/** "Power, Charger and Boost", or the first two and how many more; a block there several times is counted. */
function nameOf(all: string[]): string | undefined {
  const counts = new Map<string, number>();
  for (const n of all) counts.set(n, (counts.get(n) ?? 0) + 1);
  const names = [...counts].map(([n, k]) => (k > 1 ? `${n} × ${k}` : n));
  if (!names.length) return undefined;
  if (names.length === 1) return names[0];
  if (names.length <= 3) return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
  return `${names.slice(0, 2).join(", ")} and ${names.length - 2} more blocks`;
}

/**
 * The pages a sheet prints on. On "fit" paper: all of it on A4 when it reads there, else on A3, else cut into A3
 * pages; on one size of paper: all of it when it reads, else cut into pages of that size.
 */
export function schematicPages(d: ElectronicsDesign, sheet: Sheet, paper: SchematicPaper): PagePlan[] {
  const whole = sheetBox(d, sheet);
  const sizes: SheetSize[] = paper === "fit" ? ["A4", "A3"] : [paper];
  for (const size of sizes) if (fitOf(whole, roomOf(size, false)) >= MIN_SCALE) return [{ size }];
  const size: SheetSize = paper === "fit" ? "A3" : paper;
  const room = roomOf(size, true);
  const bounds: Box = { x1: whole.x1 - 1000, y1: whole.y1 - 1000, x2: whole.x2 + 1000, y2: whole.y2 + 1000 };
  const all = pieces(d, sheet);
  const regions = merged(bands(all, bounds, room), all, room);
  if (regions.length < 2) return [{ size }];
  const outlines = groupOutlines(d, sheet);
  // Every page of a sheet at one scale, so its words are one size throughout: the smallest any page needs.
  const scale = Math.min(...regions.map((r) => fitOf(drawnBox(clipped(drawSheet(d, sheet, false), r)), room)));
  return regions.map((region) => ({
    size,
    region,
    scale,
    name: nameOf(outlines.filter((o) => inside(region, [(o.box.x1 + o.box.x2) / 2, (o.box.y1 + o.box.y2) / 2])).map((o) => o.name)),
  }));
}

/** Liang and Barsky's cut of a straight line to a box: the part inside, or nothing. */
function clipLine(a: P2, b: P2, r: Box): [P2, P2] | undefined {
  let [t0, t1] = [0, 1];
  const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
  for (const [p, q] of [
    [-dx, a[0] - r.x1],
    [dx, r.x2 - a[0]],
    [-dy, a[1] - r.y1],
    [dy, r.y2 - a[1]],
  ] as const) {
    if (Math.abs(p) < 1e-12) {
      if (q < 0) return undefined;
    } else {
      const t = q / p;
      if (p < 0) t0 = Math.max(t0, t);
      else t1 = Math.min(t1, t);
    }
  }
  if (t0 > t1 + 1e-9) return undefined;
  return [
    [a[0] + t0 * dx, a[1] + t0 * dy],
    [a[0] + t1 * dx, a[1] + t1 * dy],
  ];
}

/** The schematic title block's cells: what this is, the board's name, and who, which revision, when and what size. */
function blockCells(frame: { x: number; y: number; w: number; h: number }, page: SchematicPage, sheetName: string): { block: TitleCell; cells: TitleCell[] } {
  const h = BLOCK.rows.reduce((a, b) => a + b, 0);
  const x = frame.x + frame.w - BLOCK.w;
  const y = frame.y + frame.h - h;
  const fit = (value: string, w: number, size: number) => Math.min(size, (w - 3) / Math.max(1, value.length * 0.6));
  let k = 0;
  const cell = (cx: number, cy: number, w: number, ch: number, label: string, value: string, size: number = TEXT.value): TitleCell => ({
    key: `field-${k++}`,
    x: cx,
    y: cy,
    w,
    h: ch,
    label,
    value,
    size: fit(value, w, size),
  });
  const [r1, r2] = BLOCK.rows;
  const t = page.title;
  const cells = [
    cell(x, y, 110, r1, "Page", page.name ? `${sheetName}: ${page.name}` : sheetName),
    cell(x + 110, y, 40, r1, "Sheet", `${page.index ?? 1} of ${page.count ?? 1}`),
    cell(x, y + r1, BLOCK.w, r2, "Board", t.title ?? "", TEXT.title),
    cell(x, y + r1 + r2, 55, BLOCK.rows[2], "Drawn by", t.author ?? ""),
    cell(x + 55, y + r1 + r2, 20, BLOCK.rows[2], "Rev", t.revision ?? "A"),
    cell(x + 75, y + r1 + r2, 45, BLOCK.rows[2], "Date", t.date ?? ""),
    cell(x + 120, y + r1 + r2, 30, BLOCK.rows[2], "Size", sizeName(page.size)),
  ];
  return { block: { key: "title", x, y, w: BLOCK.w, h, label: "", value: "", size: 0 }, cells };
}

/** A sheet's page on paper: the whole sheet, or the part of it a page of `schematicPages` shows. */
export function schematicScene(d: ElectronicsDesign, sheet: Sheet, page: SchematicPage): Scene {
  const art = drawSheet(d, sheet, page.colour !== false);
  const paper = newSheet(sheet.name, { size: page.size, landscape: true, block: { type: "Schematic", ...page.title } });
  const blank = sheetLayout(paper, { index: page.index, count: page.count });
  const { block, cells } = blockCells(blank.frame, page, sheet.name);
  const layout = { ...blank, block, cells };
  const scene = sheetScene(paper, layout, () => undefined);
  const room = roomOf(page.size, !!page.region);
  const H = layout.page.h;
  const wire = palette(page.colour !== false).wire;

  const { strokes, labels, fills, flags } = clipped(art, page.region);
  const tight = drawnBox({ strokes, labels, fills, flags });
  const s = Math.min(fitOf(tight, room), page.scale ?? Infinity);
  const ox = room.x + room.w / 2 - ((tight.x1 + tight.x2) / 2) * s;
  const oy = H - (room.y + room.h / 2) - ((tight.y1 + tight.y2) / 2) * s;
  const P = (p: P2): P2 => [ox + p[0] * s, oy + p[1] * s];

  const out: Scene = {
    ...scene,
    strokes: [...scene.strokes, ...strokes.map((x) => ({ ...x, width: Math.max(0.18, x.width * s), curve: placed(x.curve, s, ox, oy) }))],
    labels: [...scene.labels, ...labels.map((l) => ({ ...l, at: P(l.at), size: l.size * s }))],
  };
  const allFills = [...(scene.fills ?? []), ...fills.map((f) => ({ ...f, pts: f.pts.map(P) }))];
  // The flags: a short arrow out along the wire, with the net's name and the page it goes on to.
  for (const f of flags) {
    const tip = P([f.at[0] + f.out[0] * 1.5, f.at[1] + f.out[1] * 1.5]);
    const base = P(f.at);
    const side: P2 = [-f.out[1] * 0.6 * s, f.out[0] * 0.6 * s];
    allFills.push({
      layer: "visible",
      pts: [tip, [base[0] + side[0], base[1] + side[1]], [base[0] - side[0], base[1] - side[1]]],
      ...(wire ? { colour: wire } : {}),
    });
    const to = page.regions?.findIndex((g, i) => i !== page.at && inside(g, [f.at[0] + f.out[0] * 0.01, f.at[1] + f.out[1] * 0.01]));
    const where = to !== undefined && to >= 0 && page.first !== undefined ? `, page ${page.first + to}` : "";
    const across = Math.abs(f.out[0]) >= Math.abs(f.out[1]);
    out.labels.push({
      layer: "visible",
      at: across ? [tip[0] - f.out[0] * 0.4 * s, tip[1] + 0.5 * s] : [tip[0] + 0.8 * s, tip[1]],
      size: 1.27 * s,
      anchor: across ? (f.out[0] > 0 ? "end" : "start") : "start",
      baseline: across ? "alphabetic" : "central",
      text: `${f.net}${where}`,
      ...(wire ? { colour: wire } : {}),
    });
  }
  if (page.region && page.name)
    out.labels.push({ layer: "title", at: [room.x, H - (room.y - HEADING + 3)], size: TEXT.title, anchor: "start", baseline: "central", text: page.name });
  return { ...out, ...(allFills.length ? { fills: allFills } : {}) };
}

interface Clipped {
  strokes: Stroke[];
  labels: Label[];
  fills: Fill[];
  flags: { at: P2; out: P2; net: string }[];
}

/** A page's part of the drawing: lines cut at its edges, with a flag where a wire goes on, everything else kept where it is anchored. */
function clipped(art: Art, r: Box | undefined): Clipped {
  if (!r) return { strokes: art.strokes, labels: art.labels, fills: art.fills, flags: [] };

  const strokes: Stroke[] = [];
  const flags: { at: P2; out: P2; net: string }[] = [];
  for (const s of art.strokes) {
    const c = s.curve;
    if (c.kind === "line" || c.kind === "poly") {
      const pts = c.kind === "line" ? [c.a, c.b] : c.pts;
      for (let i = 0; i + 1 < pts.length; i += 1) {
        const [a, b] = [pts[i]!, pts[i + 1]!];
        const k = clipLine(a, b, r);
        if (!k) continue;
        strokes.push({ ...s, curve: { kind: "line", a: k[0], b: k[1] } });
        const net = art.nets.get(s);
        // Where a wire leaves the page, a flag says what it is and where it goes.
        for (const [end, was, from] of [
          [k[0], a, b],
          [k[1], b, a],
        ] as const)
          if (net && Math.hypot(end[0] - was[0], end[1] - was[1]) > 1e-6) {
            const len = Math.hypot(was[0] - from[0], was[1] - from[1]) || 1;
            flags.push({ at: end, out: [(was[0] - from[0]) / len, (was[1] - from[1]) / len], net });
          }
      }
    } else if (inside(r, c.c)) strokes.push(s);
  }
  const labels = art.labels.filter((l) => inside(r, l.at));
  const fills = art.fills.filter((f) =>
    inside(
      r,
      f.pts.reduce<P2>((m, p) => [m[0] + p[0] / f.pts.length, m[1] + p[1] / f.pts.length], [0, 0]),
    ),
  );

  return { strokes, labels, fills, flags };
}

/** What a page holds, boxed: its lines, its words and dots, and the flags standing out past its edges. */
function drawnBox({ strokes, labels, fills, flags }: Clipped): Box {
  const tight = empty();
  for (const s of strokes) for (const p of pointsOf(s.curve)) growBox(tight, p);
  for (const l of labels) {
    const w = textWidth(l.text, l.size);
    growBox(growBox(tight, [l.at[0] + (l.anchor === "end" ? -w : l.anchor === "middle" ? -w / 2 : 0), l.at[1] - l.size]), [
      l.at[0] + (l.anchor === "start" ? w : l.anchor === "middle" ? w / 2 : 0),
      l.at[1] + l.size,
    ]);
  }
  for (const f of fills) for (const p of f.pts) growBox(tight, p);
  // Flags stand out past the cut, so leave room for them.
  for (const f of flags) growBox(tight, [f.at[0] + f.out[0] * 2, f.at[1] + f.out[1] * 2], textWidth(f.net, 1.27) + 2);
  if (tight.x1 === Infinity) growBox(tight, [0, 0], 20);
  return tight;
}

/** The points a curve passes through, near enough to box it. */
function pointsOf(c: ViewCurve): P2[] {
  if (c.kind === "line") return [c.a, c.b];
  if (c.kind === "poly") return c.pts;
  const r = c.kind === "ellipse" ? Math.max(c.rx, c.ry) : c.r;
  return [
    [c.c[0] - r, c.c[1] - r],
    [c.c[0] + r, c.c[1] + r],
  ];
}
