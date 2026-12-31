import { boardPads, type BoardPad } from "../board";
import { REF_SIZE, boardTextLook, penFor, textPen, textStrokes, textWidth } from "../fab/font";
import { placeOnBoard } from "../geom";
import type { Board, ElectronicsDesign, Id } from "../model";
import { netlist, type Netlist } from "../nets";
import { packageOf } from "../model";
import { footprintBox, outlineBox, turnedBox } from "../sync";

/**
 * Silkscreen helpers (#1084, epic #1093): the labels a robot board wants, written for you. Each piece's name by its
 * parts, each connector pin's job beside it, the board's name and version, and a tidy that moves labels off pads,
 * holes and each other. A label made here keeps an id that says what it is for, so making them again replaces them.
 */
type Text = Board["texts"][number];
type Box = { x1: number; y1: number; x2: number; y2: number };

/** Ids of the labels made here: `sk-piece:<group>`, `sk-pin:<part>:<pad>`, `sk-title`. */
export const SILK_AUTO = "sk-";
const isAuto = (t: Text, kind = "") => t.id.startsWith(SILK_AUTO + kind);

/**
 * What the two board houses print, read from their own pages on 2026-12-31. Heights are of a capital; strokes are the
 * pen's width. PCBWay: pcbway.com/capabilities.html, "Minimum Character Width (Legend) 0.15mm", "Minimum Character
 * Height (Legend) 0.8mm". JLCPCB: jlcpcb.com/blog/pcb-silkscreen-font-guide, standard silkscreen 0.15 mm stroke and
 * 1.0 mm height (0.2 mm stroke advised), outlined letters 0.2 mm stroke and 1.5 mm height.
 */
export const SILK_HOUSES = [
  { id: "pcbway", name: "PCBWay", stroke: 0.15, height: 0.8, read: "2026-12-31", source: "https://www.pcbway.com/capabilities.html" },
  { id: "jlcpcb", name: "JLCPCB", stroke: 0.15, height: 1, read: "2026-12-31", source: "https://jlcpcb.com/blog/pcb-silkscreen-font-guide" },
] as const;

/** How tall a text's capitals print: 72% of its size, as the view and the Gerber writer draw it. */
export const capOf = (t: Pick<Text, "size">): number => t.size * 0.72;
/** The pen a silkscreen text is drawn with: 15% of a capital's height, and never thinner than the board's own rule. */
export const strokeOf = (t: Pick<Text, "size" | "bold">, least = 0): number => textPen(t, capOf(t), least);

export interface PrintProblem {
  house: string;
  text: Id;
  words: string;
  why: string;
}

/** Will it print: each silkscreen text against each house's smallest letter and thinnest stroke. */
export function printProblems(d: ElectronicsDesign): PrintProblem[] {
  const out: PrintProblem[] = [];
  const mm = (v: number) => `${Number(v.toFixed(2))} mm`;
  for (const t of d.board?.texts ?? []) {
    if (!t.layer.startsWith("silk")) continue;
    const pen = strokeOf(t, d.board?.rules.minSilkWidth);
    for (const h of SILK_HOUSES) {
      if (capOf(t) < h.height - 1e-6)
        out.push({ house: h.name, text: t.id, words: t.text, why: `its capitals are ${mm(capOf(t))} tall, and ${h.name} prints from ${mm(h.height)}` });
      else if (pen < h.stroke - 1e-6)
        out.push({ house: h.name, text: t.id, words: t.text, why: `its lines are ${mm(pen)} wide, and ${h.name} prints from ${mm(h.stroke)}` });
    }
  }
  return out;
}

/** The smallest text size whose capitals print at a house: PCBWay 1.12 mm, JLCPCB 1.39 mm. */
export const sizeFor = (height: number): number => Math.ceil((height / 0.72) * 100) / 100;
/** The size the labels written here use: capitals 1 mm tall, which both houses print, or the board's own rule if larger. */
export const safeSize = (d: ElectronicsDesign): number => Math.max(sizeFor(1), d.board?.rules.minSilkHeight ?? 0);

/** The box a text's ink covers: its strokes, as they are drawn and printed, with half the pen all round. */
export function textBox(t: Text): Box {
  const pen = textPen(t, capOf(t)) / 2;
  const pts = textStrokes(t.text, capOf(t), [t.x, t.y], boardTextLook(t)).flat();
  if (!pts.length) return { x1: t.x, y1: t.y, x2: t.x, y2: t.y };
  return {
    x1: Math.min(...pts.map((p) => p[0])) - pen,
    y1: Math.min(...pts.map((p) => p[1])) - pen,
    x2: Math.max(...pts.map((p) => p[0])) + pen,
    y2: Math.max(...pts.map((p) => p[1])) + pen,
  };
}

const hits = (a: Box, b: Box, gap = 0) => a.x1 - gap < b.x2 && b.x1 < a.x2 + gap && a.y1 - gap < b.y2 && b.y1 < a.y2 + gap;
/** A pad's box on the board, taken square on its longer side so a turned pad is covered. */
const padBox = (p: BoardPad): Box => {
  const [x, y] = p.centre ?? p.at;
  const r = Math.max(p.pad.w, p.pad.h, p.pad.drill ?? 0) / 2;
  return { x1: x - r, y1: y - r, x2: x + r, y2: y + r };
};

/** Each part's footprint on a side, as a box on the board: its pads, outline and printed reference. */
function partBoxes(d: ElectronicsDesign, side: "top" | "bottom"): { part: Id; box: Box }[] {
  const parts = new Map(d.parts.map((p) => [p.id, p]));
  return d
    .board!.placements.filter((at) => at.side === side)
    .map((at) => {
      const part = parts.get(at.part);
      const pkg = part && packageOf(d, part);
      const b = turnedBox(pkg ? footprintBox(pkg.footprint) : { x1: -1, y1: -1, x2: 1, y2: 1 }, at.rot);
      return { part: at.part, box: { x1: at.x + b.x1, y1: at.y + b.y1, x2: at.x + b.x2, y2: at.y + b.y2 } };
    });
}

/** Where each part's reference ("R1") prints on a side: centred on its place, which may be outside the footprint. */
function refBoxes(d: ElectronicsDesign, side: "top" | "bottom"): Box[] {
  const parts = new Map(d.parts.map((p) => [p.id, p]));
  const size = Math.max(REF_SIZE, d.board!.rules.minSilkHeight);
  return d
    .board!.placements.filter((at) => at.side === side && !at.refHidden)
    .flatMap((at) => {
      const part = parts.get(at.part);
      const pkg = part && packageOf(d, part);
      if (!part || !pkg) return [];
      const [x, y] = placeOnBoard(at.refAt ?? pkg.footprint.refAt ?? [0, 0], at);
      const w = textWidth(part.ref, size) / 2 + penFor(size) / 2;
      const h = size / 2 + penFor(size) / 2;
      return [{ x1: x - w, y1: y - h, x2: x + w, y2: y + h }];
    });
}

/**
 * What ink must keep clear of on a side: pad openings, drilled holes, every part's footprint (but `own`, the part a
 * pin label belongs to, whose pins it sits beside), and the board's own edge.
 */
function ground(d: ElectronicsDesign, pads: BoardPad[], side: "top" | "bottom", own?: Id, parts = true) {
  const board = d.board!;
  const solid = [
    ...pads.filter((p) => p.pad.kind !== "smd" || p.side === side).map(padBox),
    ...board.holes.map((h): Box => ({ x1: h.x - h.drill / 2, y1: h.y - h.drill / 2, x2: h.x + h.drill / 2, y2: h.y + h.drill / 2 })),
    ...(parts ? partBoxes(d, side) : []).filter((p) => p.part !== own).map((p) => p.box),
    ...(parts ? refBoxes(d, side) : []),
  ];
  const edge = outlineBox(board);
  const inside = (b: Box) => b.x1 >= edge.x1 + EDGE && b.y1 >= edge.y1 + EDGE && b.x2 <= edge.x2 - EDGE && b.y2 <= edge.y2 - EDGE;
  return { solid, inside };
}
/** Ink this near a pad is cut away by both houses when they prepare the files. */
const CLEAR = 0.15;
const EDGE = 0.3;
const sideOf = (t: Pick<Text, "layer">): "top" | "bottom" => (t.layer === "silk-bottom" ? "bottom" : "top");

const withTexts = (d: ElectronicsDesign, change: (texts: Text[]) => Text[]): ElectronicsDesign =>
  d.board ? { ...d, board: { ...d.board, texts: change(d.board.texts) } } : d;

export interface SilkResult {
  design: ElectronicsDesign;
  /** How many labels were written, and how many found no clear place and were left out. */
  made: number;
  left: number;
}

/** Places each wanted label at the first of its places that is clear of pads, holes, the edge and the labels before it. */
function place(
  d: ElectronicsDesign,
  kind: string,
  wanted: { id: string; text: string; layer: Text["layer"]; size: number; bold?: boolean; own?: Id; places: { x: number; y: number; angle?: number }[] }[],
  pads: BoardPad[],
): SilkResult {
  const kept = d.board!.texts.filter((t) => !isAuto(t, kind));
  const made: Text[] = [];
  let left = 0;
  for (const w of wanted) {
    const g = ground(d, pads, sideOf(w), w.own);
    const others = [...kept, ...made].filter((t) => t.layer === w.layer).map(textBox);
    const fit = w.places
      .map((p): Text => ({
        id: w.id,
        layer: w.layer,
        x: round(p.x),
        y: round(p.y),
        text: w.text,
        size: w.size,
        ...(p.angle ? { angle: p.angle } : {}),
        ...(w.bold ? { bold: true } : {}),
      }))
      .find((t) => {
        const b = textBox(t);
        return g.inside(b) && !g.solid.some((s) => hits(b, s, CLEAR)) && !others.some((o) => hits(b, o, CLEAR));
      });
    if (fit) made.push(fit);
    else left++;
  }
  return { design: withTexts(d, () => [...kept, ...made]), made: made.length, left };
}
const round = (v: number) => Math.round(v * 1000) / 1000;

/** A net's name as a label: a block's own net loses its tag ("MD1.AIN1" reads "AIN1"), and a net with no name gets none. */
export function pinWords(net: string): string {
  const name = net.includes(".") ? net.slice(net.lastIndexOf(".") + 1) : net;
  return !name || /^(N\$|Net-|unnamed)/i.test(name) || /^\$/.test(name) ? "" : name.replace(/^\+/, "");
}

/** A part whose pins a person plugs things into: a header, socket, terminal or a motor's own two pads, by its reference or its name. */
const isConnector = (ref: string, name: string | undefined, pads: number) =>
  pads >= 2 && pads <= 12 && (/^(J|P|CN|X)\d/i.test(ref) || /header|socket|terminal|JST|Qwiic|STEMMA|connector|\bmotor$|servo/i.test(name ?? ""));

/**
 * A label beside every connector pin, saying what is on it (#1084): "5V", "GND", "SIG1". A row of pins that runs
 * across gets its labels above or below, turned to read upwards; a row that runs up gets them to one side.
 */
export function labelPins(d: ElectronicsDesign, nl: Netlist = netlist(d)): SilkResult {
  if (!d.board) return { design: d, made: 0, left: 0 };
  const pads = boardPads(d, nl);
  const size = safeSize(d);
  const cap = capOf({ size });
  const defs = new Map(d.parts.map((p) => [p.id, d.defs[p.def]?.name]));
  const byPart = new Map<Id, BoardPad[]>();
  for (const p of pads) byPart.set(p.part, [...(byPart.get(p.part) ?? []), p]);
  const wanted: Parameters<typeof place>[2] = [];
  for (const [part, own] of byPart) {
    if (!isConnector(own[0]!.ref, defs.get(part), own.length)) continue;
    const at = d.board.placements.find((p) => p.part === part);
    const xs = own.map((p) => p.at[0]);
    const ys = own.map((p) => p.at[1]);
    const across = Math.max(...xs) - Math.min(...xs) >= Math.max(...ys) - Math.min(...ys);
    for (const p of own) {
      const text = pinWords(p.net);
      if (!text) continue;
      const w = textWidth(text, cap);
      const r = Math.max(p.pad.w, p.pad.h) / 2 + CLEAR + 0.25;
      const [x, y] = p.at;
      // Turned to read upwards, the text's height runs to the left of its start.
      const up = [
        { x: x + cap / 2, y: y + r, angle: 90 },
        { x: x + cap / 2, y: y - r - w, angle: 90 },
      ];
      const flat = [
        { x: x + r, y: y - cap / 2 },
        { x: x - r - w, y: y - cap / 2 },
      ];
      wanted.push({
        id: `${SILK_AUTO}pin:${part}:${p.pad.number}`,
        own: part,
        text,
        layer: at?.side === "bottom" ? "silk-bottom" : "silk-top",
        size,
        places: across ? [...up, ...flat] : [...flat, ...up],
      });
    }
  }
  return place(d, "pin:", wanted, pads);
}

/** A piece's name as it fits on a board: without what is in brackets, and at most 18 letters. */
export const pieceWords = (name: string): string => {
  const short = name.replace(/\s*\(.*?\)\s*/g, " ").trim();
  return short.length > 18 ? `${short.slice(0, 17).trimEnd()}.` : short;
};

/** Each piece's name printed by its parts (#1084): above them where there is room, else below. */
export function labelPieces(d: ElectronicsDesign, nl: Netlist = netlist(d)): SilkResult {
  if (!d.board) return { design: d, made: 0, left: 0 };
  const pads = boardPads(d, nl);
  const size = Math.max(safeSize(d), 1.2);
  const cap = capOf({ size });
  const wanted: Parameters<typeof place>[2] = [];
  for (const sheet of d.sheets)
    for (const g of sheet.groups ?? []) {
      if (!g.block) continue;
      const parts = new Set(sheet.symbols.filter((s) => g.members.includes(s.id)).map((s) => s.part));
      const own = partBoxes(d, "top")
        .filter((p) => parts.has(p.part))
        .map((p) => p.box);
      if (!own.length) continue;
      const box = own.reduce((a, b) => ({ x1: Math.min(a.x1, b.x1), y1: Math.min(a.y1, b.y1), x2: Math.max(a.x2, b.x2), y2: Math.max(a.y2, b.y2) }));
      const text = pieceWords(g.name ?? g.block.tag);
      const w = textWidth(text, cap);
      const x = (box.x1 + box.x2) / 2 - w / 2;
      const gap = 0.6;
      wanted.push({
        id: `${SILK_AUTO}piece:${g.id}`,
        text,
        layer: "silk-top",
        size,
        // Above, below, then a little further each way, and at the cluster's left edge.
        places: [0, 1.2, 2.4].flatMap((more) => [
          { x, y: box.y2 + gap + more },
          { x, y: box.y1 - gap - cap - more },
          { x: box.x1, y: box.y2 + gap + more },
          { x: box.x1, y: box.y1 - gap - cap - more },
        ]),
      });
    }
  return place(d, "piece:", wanted, pads);
}

/** The board's name and version in a corner (#1084): bottom left first, then the other corners. */
export type TitleStyle = "plain" | "bold" | "boxed";
/** The box round a boxed board name: a silkscreen rectangle this far from the ink, drawn with the thinnest line both houses print. */
export const TITLE_BOX = `${SILK_AUTO}title-box`;
const BOX_GAP = 0.6;
const BOX_PEN = 0.15;

/**
 * Draws, redraws or removes the box round the board's name (#1084). With no `on`, a box that is there is fitted to
 * the name again, so it follows the name when Tidy moves it or the words change.
 */
export function boxTitle(d: ElectronicsDesign, on?: boolean): ElectronicsDesign {
  if (!d.board) return d;
  const had = d.board.shapes.some((x) => x.id === TITLE_BOX);
  const title = d.board.texts.find((t) => t.id === `${SILK_AUTO}title`);
  const shapes = d.board.shapes.filter((x) => x.id !== TITLE_BOX);
  if (!(on ?? had) || !title) return had ? { ...d, board: { ...d.board, shapes } } : d;
  const b = textBox(title);
  const g = BOX_GAP + BOX_PEN / 2;
  const box = {
    id: TITLE_BOX,
    layer: title.layer,
    kind: "rect" as const,
    x1: round(b.x1 - g),
    y1: round(b.y1 - g),
    x2: round(b.x2 + g),
    y2: round(b.y2 + g),
    width: BOX_PEN,
  };
  return { ...d, board: { ...d.board, shapes: [...shapes, box] } };
}
/** How the board's name is lettered now. */
export const titleStyle = (d: ElectronicsDesign): TitleStyle =>
  d.board?.shapes.some((x) => x.id === TITLE_BOX) ? "boxed" : d.board?.texts.some((t) => t.id === `${SILK_AUTO}title` && t.bold) ? "bold" : "plain";

export function labelBoard(d: ElectronicsDesign, name: string, version = "", nl: Netlist = netlist(d), style: TitleStyle = "plain"): SilkResult {
  const text = [name.trim(), version.trim()].filter(Boolean).join(" ");
  if (!d.board || !text) return { design: d, made: 0, left: 0 };
  const size = Math.max(safeSize(d), 1.5);
  const cap = capOf({ size });
  const w = textWidth(text, cap);
  const e = outlineBox(d.board);
  // A boxed name keeps its box, not just its letters, clear of the edge.
  const m = style === "boxed" ? 1.5 + BOX_GAP + BOX_PEN : 1.5;
  const places = [0, 2, 4, 6].flatMap((up) => [
    { x: e.x1 + m, y: e.y1 + m + up },
    { x: e.x2 - m - w, y: e.y1 + m + up },
    { x: e.x1 + m, y: e.y2 - m - cap - up },
    { x: e.x2 - m - w, y: e.y2 - m - cap - up },
  ]);
  const r = place(d, "title", [{ id: `${SILK_AUTO}title`, text, layer: "silk-top", size, bold: style === "bold", places }], boardPads(d, nl));
  return { ...r, design: boxTitle(r.design, r.made > 0 && style === "boxed") };
}

/**
 * A clear place for a box of ink w by h mm on one side's silkscreen (#1084): its bottom left corner, or null when the
 * board has no room. The corners come first, then a sweep in from the bottom left, 1 mm at a time.
 */
export function freeSpot(
  d: ElectronicsDesign,
  w: number,
  h: number,
  side: "top" | "bottom" = "top",
  nl: Netlist = netlist(d),
): { x: number; y: number } | null {
  if (!d.board) return null;
  const g = ground(d, boardPads(d, nl), side);
  const texts = d.board.texts.filter((t) => t.layer === `silk-${side}`).map(textBox);
  const e = outlineBox(d.board);
  const m = 1;
  const clear = (x: number, y: number) => {
    const b: Box = { x1: x, y1: y, x2: x + w, y2: y + h };
    return g.inside(b) && !g.solid.some((s) => hits(b, s, CLEAR)) && !texts.some((t) => hits(b, t, CLEAR));
  };
  const spots: [number, number][] = [
    [e.x2 - m - w, e.y1 + m],
    [e.x1 + m, e.y1 + m],
    [e.x2 - m - w, e.y2 - m - h],
    [e.x1 + m, e.y2 - m - h],
  ];
  for (let y = e.y1 + m; y + h <= e.y2 - m; y += 1) for (let x = e.x1 + m; x + w <= e.x2 - m; x += 1) spots.push([x, y]);
  const at = spots.find(([x, y]) => clear(x, y));
  return at ? { x: round(at[0]), y: round(at[1]) } : null;
}

/**
 * Tidy (#1084): each silkscreen text that sits on a pad, a hole, the edge or another text is slid to the nearest
 * clear place within 5 mm. `moved` are the ones that moved; `stuck` found nowhere and stay where they were.
 */
export function tidySilk(d: ElectronicsDesign, nl: Netlist = netlist(d)): { design: ElectronicsDesign; moved: Id[]; stuck: Id[] } {
  if (!d.board) return { design: d, moved: [], stuck: [] };
  const pads = boardPads(d, nl);
  const moved: Id[] = [];
  const stuck: Id[] = [];
  const done: Text[] = [];
  const steps: [number, number][] = [];
  for (let r = 0.5; r <= 5; r += 0.5) for (let k = 0; k < 8; k++) steps.push([r * Math.cos((k * Math.PI) / 4), r * Math.sin((k * Math.PI) / 4)]);
  for (const t of d.board.texts) {
    if (!t.layer.startsWith("silk")) {
      done.push(t);
      continue;
    }
    // Text you put on a part on purpose stays there: only pads, holes, the edge and other text move it.
    const g = ground(d, pads, sideOf(t), undefined, false);
    const others = done.filter((o) => o.layer === t.layer).map(textBox);
    const clear = (x: Text) => {
      const b = textBox(x);
      return g.inside(b) && !g.solid.some((s) => hits(b, s, CLEAR)) && !others.some((o) => hits(b, o, CLEAR));
    };
    if (clear(t)) {
      done.push(t);
      continue;
    }
    const to = steps.map(([dx, dy]): Text => ({ ...t, x: round(t.x + dx), y: round(t.y + dy) })).find(clear);
    if (to) moved.push(t.id);
    else stuck.push(t.id);
    done.push(to ?? t);
  }
  return { design: moved.length ? boxTitle(withTexts(d, () => done)) : d, moved, stuck };
}

/** How many of the board's texts were written here, by kind. */
export const autoCounts = (d: ElectronicsDesign) => ({
  pins: (d.board?.texts ?? []).filter((t) => isAuto(t, "pin:")).length,
  pieces: (d.board?.texts ?? []).filter((t) => isAuto(t, "piece:")).length,
  title: (d.board?.texts ?? []).some((t) => isAuto(t, "title")),
});

/** Takes away the labels written here, of one kind or all. */
export const clearAuto = (d: ElectronicsDesign, kind = ""): ElectronicsDesign => boxTitle(withTexts(d, (ts) => ts.filter((t) => !isAuto(t, kind))));
