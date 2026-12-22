import { boardSize, byRef, netlist, outlinePoints, pinKey, type ElectronicsDesign, type Id, type P2 } from "@bettercad/electronics";
import { ampsPoints, ampsText, netAmps, overBudget, TRACK_RISE } from "@bettercad/electronics/amps";
import { trackCurrent } from "@bettercad/electronics/calc";
import { stackOf } from "@bettercad/electronics/pcb/stack";
import { standardOf } from "@bettercad/electronics/standards";
import type { Label, Scene, SceneImage, Stroke } from "../drawing/export/scene";

/**
 * A board's datasheet (#1004): what a person who solders, wires or uses the board needs on paper. A picture of it,
 * what it does, its power rails and their limits, its size and mounting holes, the pinout of every connector, and the
 * parts list with what each part is for. Facts come from the design alone: a section with nothing to say is left out
 * rather than guessed at, and a board drawn by hand, with no blocks or notes, still gets each part's description.
 */

export interface PowerRow {
  net: string;
  /** "3.3 V", read from the rail's name; empty when the name doesn't say. */
  volts: string;
  /** The blocks that supply it: "5 V regulator". */
  from: string[];
  /** What its supplies give together, amps, when they say. */
  gives?: number;
  /** The most any one block on it draws, amps, when one says. */
  draws?: number;
  /** The narrowest track on it, mm, and what that carries at a 10 °C rise. */
  track?: { width: number; amps: number };
  /** True when its blocks ask for more than its supplies give. */
  over: boolean;
}

export interface PinRow {
  pin: string;
  name: string;
  /** The net it is on, "Not connected", or empty when nothing is joined to it. */
  net: string;
}

export interface Connector {
  ref: string;
  /** The connector the board plugs into its host with (#954): only the pins the board uses are listed. */
  host?: boolean;
  name: string;
  value: string;
  purpose?: string;
  pins: PinRow[];
}

export interface PartRow {
  refs: string[];
  value: string;
  name: string;
  purpose?: string;
  fitted: boolean;
}

export interface Hole {
  n: number;
  /** From the board's bottom left corner, mm. */
  x: number;
  y: number;
  drill: number;
}

export interface DatasheetFacts {
  title: string;
  /** Sentences that say what the board does. */
  does: string[];
  /** One line of plain facts: size, layers, parts. */
  summary: string;
  size: { w: number; h: number; thickness: number; layers: number; outline: P2[]; cutouts: P2[][] };
  holes: Hole[];
  power: PowerRow[];
  connectors: Connector[];
  parts: PartRow[];
}

/** A connector's reference prefix: J, P, CN or X. Power symbols (#PWR) and mounting holes (H) are not connectors. */
const CONNECTOR = /^(J|P|CN|X|CON)$/i;
const GROUND = /^(GND|AGND|DGND|PGND|VSS|0V)$/i;
const round = (v: number, step = 0.01) => Math.round(v / step) * step;
const mm = (v: number) => `${Number(round(v).toFixed(2))} mm`;

/** "3.3 V" from "+3V3", "5 V" from "+5V" or "VCC_5V", "0 V" for ground. Nothing when the name doesn't say. */
export function voltsOf(net: string): string {
  if (GROUND.test(net)) return "0 V";
  const split = /(\d+)V(\d+)/i.exec(net);
  if (split) return `${Number(`${split[1]}.${split[2]}`)} V`;
  const plain = /(\d+(?:\.\d+)?)\s?V(?![A-Z0-9])/i.exec(net);
  return plain ? `${Number(plain[1])} V` : "";
}

/** "A, B and C". */
export const listed = (xs: string[]): string => (xs.length < 2 ? (xs[0] ?? "") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);

/** The words for what each part is for: its own note, else its block's note for it, else nothing. */
function purposes(d: ElectronicsDesign): Map<Id, string> {
  const out = new Map<Id, string>();
  for (const sheet of d.sheets) for (const g of sheet.groups ?? []) for (const [id, note] of Object.entries(g.block?.notes ?? {})) if (note) out.set(id, note);
  // A part's own note (Ask AI's loose parts) wins over its block's.
  for (const p of d.parts) {
    const own = (p as { note?: string }).note;
    if (own) out.set(p.id, own);
  }
  return out;
}

/** What the person asked the board to do, and the second opinion's summary, where Ask AI built it. */
function briefOf(d: ElectronicsDesign): { asked?: string; does?: string } {
  const b = (d as { brief?: { asked?: string; review?: { does?: string } } }).brief;
  return { asked: b?.asked?.trim() || undefined, does: b?.review?.does?.trim() || undefined };
}

export function datasheetFacts(d: ElectronicsDesign, title: string): DatasheetFacts | null {
  const board = d.board;
  if (!board) return null;
  const nl = netlist(d);
  const notes = purposes(d);
  const real = d.parts.filter((p) => !p.ref.startsWith("#") && !d.defs[p.def]?.symbol.power);

  // Size and holes, from the board's bottom left corner.
  const box = boardSize(board);
  const at = (p: P2): P2 => [round(p[0] - box.x), round(p[1] - box.y)];
  const holes = [...board.holes]
    .sort((a, b) => b.y - a.y || a.x - b.x)
    .map((h, i): Hole => ({ n: i + 1, x: round(h.x - box.x), y: round(h.y - box.y), drill: h.drill }));
  const size = {
    w: box.w,
    h: box.h,
    thickness: board.thickness,
    layers: board.copperLayers,
    outline: outlinePoints(board.outline).map(at),
    cutouts: (board.cutouts ?? []).map((c) => outlinePoints(c).map(at)),
  };

  // Power rails: nets a power symbol names, or that a block supplies or draws from.
  const points = ampsPoints(d, nl);
  const most = netAmps(d, nl, points);
  const over = new Set(overBudget(d, nl, points).map((b) => b.net));
  const rails = new Set(nl.nets.filter((n) => n.power.length).map((n) => n.name));
  for (const p of points) if (p.kind !== "load") rails.add(p.net);
  const outer = stackOf(board).plies.find((p) => p.kind === "copper")?.thickness ?? 0.035;
  const oz = outer / 0.035;
  const power = [...rails]
    .map((net): PowerRow => {
      const supplies = points.filter((p) => p.net === net && p.kind === "power-out");
      const widths = board.tracks.filter((t) => t.net === net);
      const narrow = widths.length ? widths.reduce((a, b) => (b.width < a.width ? b : a)) : undefined;
      return {
        net,
        volts: voltsOf(net),
        from: [...new Set(supplies.map((p) => p.name))],
        ...(supplies.length ? { gives: supplies.reduce((s, p) => s + p.amps, 0) } : {}),
        ...(most.has(net) ? { draws: most.get(net)!.amps } : {}),
        ...(narrow
          ? {
              track: {
                width: narrow.width,
                amps: trackCurrent(narrow.width, { rise: TRACK_RISE, oz, outer: narrow.layer === "top" || narrow.layer === "bottom" }),
              },
            }
          : {}),
        over: over.has(net),
      };
    })
    // Ground last, the rest by voltage then name.
    .sort((a, b) => +GROUND.test(a.net) - +GROUND.test(b.net) || (parseFloat(a.volts) || 0) - (parseFloat(b.volts) || 0) || a.net.localeCompare(b.net));

  // Connectors and their pins.
  const host = board.standard?.host;
  const connectors = real
    .filter((p) => p.id === host || CONNECTOR.test(d.defs[p.def]?.prefix ?? "") || /^(J|CN|X)\d/i.test(p.ref))
    .sort((a, b) => byRef(a.ref, b.ref))
    .map((p): Connector => {
      const def = d.defs[p.def]!;
      const seen = new Set<string>();
      const pins = def.symbol.pins
        .filter((pin) => !seen.has(pin.number) && seen.add(pin.number))
        .map((pin): PinRow => {
          const k = pinKey(p.id, pin.number);
          const net = nl.of.get(k);
          const named = pin.name && pin.name !== "~" && pin.name !== pin.number && !/^pin[\s_]*\d+$/i.test(pin.name);
          return { pin: pin.number, name: named ? pin.name : "", net: net ?? (nl.noConnect.has(k) ? "Not connected" : "") };
        })
        .filter((pin) => p.id !== host || (pin.net && pin.net !== "Not connected"))
        .sort((a, b) => byRef(a.pin, b.pin));
      const purpose = notes.get(p.id) ?? def.description;
      return { ref: p.ref, name: def.name, value: p.value, ...(purpose ? { purpose } : {}), ...(p.id === host ? { host: true } : {}), pins };
    });

  // The parts list: one row for each kind of part doing one job.
  const rows = new Map<string, PartRow>();
  for (const p of [...real].sort((a, b) => byRef(a.ref, b.ref))) {
    const def = d.defs[p.def];
    const purpose = notes.get(p.id) ?? def?.description;
    const fitted = p.fitted !== false;
    const k = `${p.def}|${p.value}|${purpose ?? ""}|${fitted}`;
    const row = rows.get(k);
    if (row) row.refs.push(p.ref);
    else rows.set(k, { refs: [p.ref], value: p.value, name: def?.name ?? "", ...(purpose ? { purpose } : {}), fitted });
  }
  const parts = [...rows.values()];

  // What it does.
  const brief = briefOf(d);
  const does: string[] = [];
  if (brief.does) does.push(brief.does);
  else if (brief.asked) does.push(`Made for: ${brief.asked}`);
  const std = standardOf(board);
  if (std) does.push(`It is ${std.article} ${std.name}: it plugs into ${std.article === "an" && /^[AEIOU]/i.test(std.host) ? "an" : "a"} ${std.host}.`);
  if (!brief.does) {
    const blocks = [...new Set(d.sheets.flatMap((s) => (s.groups ?? []).filter((g) => g.block).map((g) => g.name)))];
    if (blocks.length) does.push(`It is built from these circuit blocks: ${listed(blocks)}.`);
    const chips = real.filter((p) => /^(U|IC)\d/i.test(p.ref)).map((p) => `${p.value || d.defs[p.def]?.name} (${p.ref})`);
    if (chips.length) does.push(`Its main ${chips.length === 1 ? "chip is" : "chips are"} ${listed(chips)}.`);
    // What plugs into it, by the names its connectors were given: "Servo 1 (J3)".
    const plugs = connectors.filter((c) => !c.host).map((c) => `${c.value && c.value !== c.name ? c.value : c.name} (${c.ref})`);
    if (plugs.length) does.push(`It connects to the outside through ${listed(plugs)}.`);
  }
  const summary = `${mm(box.w)} × ${mm(box.h)}, ${mm(board.thickness)} thick, ${board.copperLayers} copper layers, ${real.length} part${real.length === 1 ? "" : "s"}${holes.length ? `, ${holes.length} mounting hole${holes.length === 1 ? "" : "s"}` : ""}.`;

  return { title, does, summary, size, holes, power, connectors, parts };
}

// ---------------------------------------------------------------- the pages

/** A4 upright, mm. */
const PAGE = { w: 210, h: 297, margin: 15 };
const TEXT = { title: 8, head: 4.6, sub: 3.6, body: 3, small: 2.4 };
const LINE = 1.45;
/** A letter's width for its size, on average: near enough to wrap a line before it reaches the margin. */
const WIDTH = 0.53;

/** Text broken into lines that fit a width, mm. */
export function wrap(text: string, size: number, width: number): string[] {
  const most = Math.max(4, Math.floor(width / (size * WIDTH)));
  const out: string[] = [];
  for (const para of text.split("\n")) {
    let line = "";
    for (const word of para.split(/\s+/).filter(Boolean)) {
      if (!line) line = word;
      else if (line.length + 1 + word.length <= most) line += ` ${word}`;
      else {
        out.push(line);
        line = word;
      }
      while (line.length > most) {
        out.push(line.slice(0, most));
        line = line.slice(most);
      }
    }
    out.push(line);
  }
  return out;
}

interface Column {
  head: string;
  /** Share of the table's width. */
  w: number;
  align?: "start" | "end";
}

/** A picture of the board for the first page: a JPEG, its size in pixels, and the board's size it shows, mm. */
export interface DatasheetPicture {
  data: string;
  px: { w: number; h: number };
}

/**
 * The datasheet as pages: A4 upright, black on white, lines and text only but for the board's picture. Tables that
 * run off a page carry on over the next one under their heads again.
 */
export function datasheetScenes(f: DatasheetFacts, o: { date?: string; picture?: DatasheetPicture } = {}): Scene[] {
  const pages: Scene[] = [];
  let page!: Scene;
  let y = 0; // From the top of the page, down.
  const left = PAGE.margin;
  const right = PAGE.w - PAGE.margin;
  const width = right - left;
  const bottom = PAGE.h - PAGE.margin - 8;
  const Y = (v: number) => PAGE.h - v;
  const newPage = () => {
    page = { w: PAGE.w, h: PAGE.h, strokes: [], labels: [], fills: [], images: [] };
    pages.push(page);
    y = PAGE.margin;
  };
  const text = (t: string, x: number, at: number, size: number, anchor: Label["anchor"] = "start") =>
    t && page.labels.push({ layer: "visible", at: [x, Y(at)], size, anchor, baseline: "alphabetic", text: t });
  const rule = (x1: number, x2: number, at: number, w = 0.2, layer: Stroke["layer"] = "visible") =>
    page.strokes.push({ layer, width: w, curve: { kind: "line", a: [x1, Y(at)], b: [x2, Y(at)] } });
  const room = (h: number) => {
    if (y + h > bottom) newPage();
  };
  const paragraph = (t: string, size = TEXT.body, x = left, w = width) => {
    for (const l of wrap(t, size, w)) {
      room(size * LINE);
      y += size * LINE;
      text(l, x, y, size);
    }
  };
  const heading = (t: string, keep = 20) => {
    room(TEXT.head * 2.2 + keep);
    y += TEXT.head * 2.2;
    text(t, left, y, TEXT.head);
    rule(left, right, y + 1.6, 0.35);
    y += 2;
  };
  const table = (cols: Column[], rows: string[][], size = TEXT.body) => {
    const total = cols.reduce((s, c) => s + c.w, 0);
    const xs: number[] = [];
    let x = left;
    for (const c of cols) {
      xs.push(x);
      x += (c.w / total) * width;
    }
    const cellW = (i: number) => (cols[i]!.w / total) * width - 2;
    const head = () => {
      room(size * LINE * 3);
      y += size * LINE;
      cols.forEach((c, i) => text(c.head, c.align === "end" ? xs[i]! + cellW(i) : xs[i]!, y, TEXT.small, c.align ?? "start"));
      rule(left, right, y + 1.2, 0.25);
      y += 1.2;
    };
    head();
    for (const r of rows) {
      const lines = r.map((cell, i) => wrap(cell, size, cellW(i)));
      const h = Math.max(...lines.map((l) => l.length)) * size * LINE + 1;
      if (y + h > bottom) {
        newPage();
        head();
      }
      lines.forEach((ls, i) =>
        ls.forEach((l, k) => text(l, cols[i]!.align === "end" ? xs[i]! + cellW(i) : xs[i]!, y + (k + 1) * size * LINE, size, cols[i]!.align ?? "start")),
      );
      y += h;
      rule(left, right, y, 0.1);
    }
  };

  newPage();
  // Title and what it does.
  y += TEXT.title;
  text(f.title, left, y, TEXT.title);
  text(`Datasheet${o.date ? `, ${o.date}` : ""}`, right, y, TEXT.body, "end");
  rule(left, right, y + 2.5, 0.5);
  y += 4;
  for (const s of f.does) {
    paragraph(s, TEXT.sub);
    y += 1;
  }
  paragraph(f.summary, TEXT.body);

  // The board's picture: as large as fits a third of the page.
  if (o.picture) {
    const most = { w: width, h: 85 };
    const k = Math.min(most.w / f.size.w, most.h / f.size.h);
    const [w, h] = [f.size.w * k, f.size.h * k];
    room(h + 8);
    y += 5;
    const image: SceneImage = { data: o.picture.data, px: o.picture.px, at: [left + (width - w) / 2, Y(y + h)], w, h };
    page.images!.push(image);
    y += h;
    text("The top of the board", PAGE.w / 2, y + 4, TEXT.small, "middle");
    y += 4;
  }

  // Size and mounting holes: the outline to scale with its sizes, and where each hole is.
  heading("Size and mounting holes", 60);
  {
    const most = { w: width * 0.55, h: 70 };
    const k = Math.min(most.w / Math.max(f.size.w, 1), most.h / Math.max(f.size.h, 1));
    const ox = left + 10;
    const top = y + 6;
    const oy = top + f.size.h * k; // The board's y = 0, from the top of the page.
    const P = (p: P2): P2 => [ox + p[0] * k, Y(oy - p[1] * k)];
    for (const loop of [f.size.outline, ...f.size.cutouts])
      if (loop.length > 1) page.strokes.push({ layer: "visible", width: 0.4, curve: { kind: "poly", pts: [...loop, loop[0]!].map(P) } });
    for (const h of f.holes) {
      page.strokes.push({ layer: "visible", width: 0.25, curve: { kind: "circle", c: P([h.x, h.y]), r: Math.max(0.6, (h.drill / 2) * k) } });
      // Its number on the side towards the middle of the board, clear of the edge.
      const c = P([h.x, h.y]);
      const gap = Math.max(1.2, (h.drill / 2) * k + 0.8);
      const inward = h.x > f.size.w / 2 ? -1 : 1;
      const up = h.y > f.size.h / 2 ? -1 : 1;
      page.labels.push({
        layer: "visible",
        at: [c[0] + inward * gap, c[1] + up * gap + (up < 0 ? -TEXT.small * 0.7 : 0)],
        size: TEXT.small,
        anchor: inward > 0 ? "start" : "end",
        baseline: "alphabetic",
        text: String(h.n),
      });
    }
    // Overall sizes: across under the board, up beside it.
    const under = oy + 5;
    page.strokes.push({ layer: "dimension", width: 0.18, curve: { kind: "line", a: [ox, Y(under)], b: [ox + f.size.w * k, Y(under)] } });
    for (const x of [ox, ox + f.size.w * k])
      page.strokes.push({ layer: "dimension", width: 0.18, curve: { kind: "line", a: [x, Y(under - 1.5)], b: [x, Y(under + 1.5)] } });
    text(mm(f.size.w), ox + (f.size.w * k) / 2, under + 4, TEXT.small, "middle");
    const side = ox - 4;
    page.strokes.push({ layer: "dimension", width: 0.18, curve: { kind: "line", a: [side, Y(top)], b: [side, Y(oy)] } });
    for (const v of [top, oy]) page.strokes.push({ layer: "dimension", width: 0.18, curve: { kind: "line", a: [side - 1.5, Y(v)], b: [side + 1.5, Y(v)] } });
    page.labels.push({
      layer: "visible",
      at: [side - 1.5, Y((top + oy) / 2)],
      size: TEXT.small,
      anchor: "middle",
      baseline: "alphabetic",
      text: mm(f.size.h),
      turn: Math.PI / 2,
    });
    const drawn = under + 6;
    // Beside the drawing: the facts, then the holes.
    const tx = left + most.w + 18;
    let ty = top;
    const fact = (k2: string, v: string) => {
      ty += TEXT.body * LINE;
      text(k2, tx, ty, TEXT.small);
      text(v, right, ty, TEXT.body, "end");
    };
    fact("Width", mm(f.size.w));
    fact("Height", mm(f.size.h));
    fact("Thickness", mm(f.size.thickness));
    fact("Copper layers", String(f.size.layers));
    if (f.holes.length) {
      ty += 3;
      fact("Hole", "X, Y and drill");
      for (const h of f.holes) fact(String(h.n), `${Number(h.x.toFixed(2))}, ${Number(h.y.toFixed(2))} mm, ${mm(h.drill)}`);
    }
    y = Math.max(drawn, ty + 2);
    paragraph("Positions are from the board's bottom left corner, seen from the top.", TEXT.small);
  }

  if (f.power.length) {
    heading("Power");
    table(
      [
        { head: "Rail", w: 1.3 },
        { head: "Voltage", w: 0.9 },
        { head: "Supplied by", w: 2 },
        { head: "Supplies give", w: 1.1, align: "end" },
        { head: "Most drawn", w: 1.1, align: "end" },
        { head: "Narrowest track", w: 1.6, align: "end" },
      ],
      f.power.map((r) => [
        r.net,
        r.volts || "–",
        r.from.length ? r.from.join(", ") : "–",
        r.gives !== undefined ? ampsText(r.gives) : "–",
        r.draws !== undefined ? `${ampsText(r.draws)}${r.over ? " (too much)" : ""}` : "–",
        r.track ? `${mm(r.track.width)}, ${ampsText(r.track.amps)}` : "–",
      ]),
    );
    paragraph(
      `Currents are the figures the circuit blocks state; a dash means none says. A track's current is what it carries warming ${TRACK_RISE} °C.`,
      TEXT.small,
    );
  }

  if (f.connectors.length) {
    heading("Pinout");
    for (const c of f.connectors) {
      room(TEXT.sub * LINE * 4);
      y += TEXT.sub * LINE + 1;
      text(`${c.ref}  ${c.value && c.value !== c.name ? `${c.value}, ` : ""}${c.name}`, left, y, TEXT.sub);
      if (c.purpose) paragraph(c.purpose, TEXT.small);
      if (c.host) paragraph("Only the pins this board uses.", TEXT.small);
      // A long row of pins goes in two columns, the first half down the left.
      const half = c.pins.length > 8 ? Math.ceil(c.pins.length / 2) : c.pins.length;
      // The name column only where some pin has a name of its own.
      const named = c.pins.some((p) => p.name);
      const cell = (p?: PinRow) => (p ? [p.pin, ...(named ? [p.name || "–"] : []), p.net || "–"] : named ? ["", "", ""] : ["", ""]);
      const one: Column[] = [{ head: "Pin", w: 0.5 }, ...(named ? [{ head: "Name", w: 1 }] : []), { head: "Net", w: named ? 1.6 : 2.6 }];
      table(
        half < c.pins.length ? [...one, ...one] : one,
        Array.from({ length: half }, (_, i) => (half < c.pins.length ? [...cell(c.pins[i]), ...cell(c.pins[i + half])] : cell(c.pins[i]))),
        TEXT.small,
      );
      y += 2;
    }
  }

  heading("Parts");
  table(
    [
      { head: "Qty", w: 0.45 },
      { head: "Reference", w: 1.2 },
      { head: "Value", w: 1.1 },
      { head: "Part", w: 1.7 },
      { head: "What it is for", w: 3 },
    ],
    f.parts.map((r) => [String(r.refs.length), r.refs.join(", "), r.value, r.name, `${r.purpose ?? ""}${r.fitted ? "" : " Not fitted."}`.trim() || "–"]),
    TEXT.small,
  );

  // Every page's foot: the board, and which page.
  pages.forEach((p, i) => {
    page = p;
    rule(left, right, PAGE.h - PAGE.margin - 3, 0.2);
    text(`${f.title}, datasheet`, left, PAGE.h - PAGE.margin + 1, TEXT.small);
    text(`Page ${i + 1} of ${pages.length}. Made with BetterCad`, right, PAGE.h - PAGE.margin + 1, TEXT.small, "end");
    if (!p.images?.length) delete p.images;
    if (!p.fills?.length) delete p.fills;
  });
  return pages;
}

/** The board's top as a JPEG on white for the datasheet, in a browser. Nothing where a canvas can't be had. */
export async function datasheetPicture(d: ElectronicsDesign): Promise<DatasheetPicture | undefined> {
  if (typeof document === "undefined") return undefined;
  try {
    const { boardPicture } = await import("./boardPicture");
    const pic = boardPicture(d, "top");
    if (!pic) return undefined;
    const img = new Image();
    await new Promise<void>((ok, bad) => {
      img.onload = () => ok();
      img.onerror = () => bad(new Error("The board's picture didn't load."));
      img.src = pic.url;
    });
    const canvas = document.createElement("canvas");
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    const ctx = canvas.getContext("2d");
    if (!ctx || !canvas.width) return undefined;
    // A JPEG has no see-through parts: what is off the board's shape is the page's white.
    ctx.fillStyle = "#fff"; // the paper of a printed page, white in every theme
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0);
    const data = canvas.toDataURL("image/jpeg", 0.9);
    return data.startsWith("data:image/jpeg") ? { data, px: { w: canvas.width, h: canvas.height } } : undefined;
  } catch {
    return undefined;
  }
}

/** The datasheet's pages for a design, with the board's picture where the browser can draw it. None without a board. */
export async function datasheetPages(d: ElectronicsDesign, title: string): Promise<Scene[]> {
  const facts = datasheetFacts(d, title);
  if (!facts) return [];
  return datasheetScenes(facts, { date: new Date().toISOString().slice(0, 10), picture: await datasheetPicture(d) });
}

/** The datasheet as a PDF of its own. */
export async function datasheetPdf(d: ElectronicsDesign, title: string, author?: string): Promise<ArrayBuffer> {
  const pages = await datasheetPages(d, title);
  if (!pages.length) throw new Error("Push to PCB first to make a datasheet.");
  const { exportPdfPages } = await import("../drawing/ExportCard");
  return exportPdfPages(pages, { title: `${title} datasheet`, author });
}
