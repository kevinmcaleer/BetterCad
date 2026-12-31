import { arrange, type Piece } from "./arrange";
import { emptyBox, grow, placeOnBoard, turn, type Box } from "./geom";
import {
  eid,
  emptyBoard,
  isPower,
  isSocket,
  packageOf,
  padsOfPin,
  rectOutline,
  type BlockCopper,
  type Board,
  type ElectronicsDesign,
  type FootprintDef,
  type Id,
  type P2,
  type PackageChoice,
  type Part,
  type Placement,
  type SchGroup,
} from "./model";
import { byRef, netlist, pinKey, type Netlist } from "./nets";
import { outlinePoints, pointInPolygon } from "./outlineGeom";

/**
 * The change list (#620): what has to happen to the board for it to match the schematic. Nothing here changes the
 * design; `applyChanges` does, as one step, after the person has seen the list.
 */
export type Change =
  | { kind: "make-board" }
  | { kind: "add-part"; part: Id; ref: string }
  | { kind: "remove-part"; part: Id; ref: string }
  | { kind: "change-footprint"; part: Id; ref: string; from: string; to: string }
  /** A net got a new name; its copper follows. */
  | { kind: "rename-net"; from: string; to: string; copper: number }
  /** A net is gone but copper is still on the board for it. The copper stays until it is removed by hand. */
  | { kind: "dead-net"; net: string; copper: number }
  /** A part has no footprint, so it cannot go on the board. */
  | { kind: "no-footprint"; part: Id; ref: string };

/** Changes that stop a push until they are fixed. */
export const blocks = (c: Change): boolean => c.kind === "no-footprint";

/** One line for the card, in plain words. */
export function describeChange(c: Change): string {
  switch (c.kind) {
    case "make-board":
      return "Make a 2-layer board, 1.6 mm thick";
    case "add-part":
      return `Add ${c.ref} to the board`;
    case "remove-part":
      return `Remove ${c.ref} from the board`;
    case "change-footprint":
      return `${c.ref}: footprint changes from ${c.from} to ${c.to}`;
    case "rename-net":
      return `Net ${c.from} becomes ${c.to}${c.copper ? `, with ${c.copper} ${c.copper === 1 ? "piece" : "pieces"} of copper` : ""}`;
    case "dead-net":
      return `Net ${c.net} is gone but ${c.copper} ${c.copper === 1 ? "piece" : "pieces"} of copper still use it`;
    case "no-footprint":
      return `${c.ref} has no footprint, so it can't go on the board`;
  }
}

/** The pins of each net, as the board last saw them. */
export function netPins(nl: Netlist): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const n of nl.nets) if (n.pins.length) out[n.name] = n.pins.map((p) => pinKey(p.part, p.pin)).sort();
  return out;
}

function copperOn(board: Board, net: string): number {
  return board.tracks.filter((t) => t.net === net).length + board.vias.filter((v) => v.net === net).length + board.pours.filter((p) => p.net === net).length;
}

/** Compares the schematic with the board. An empty list means the board is in step. */
export function boardChanges(d: ElectronicsDesign, nl: Netlist = netlist(d)): Change[] {
  const out: Change[] = [];
  const board = d.board;
  if (!board) out.push({ kind: "make-board" });
  const placed = new Map((board?.placements ?? []).map((p) => [p.part, p]));
  const real = d.parts.filter((p) => !isPower(d, p)).sort((a, b) => byRef(a.ref, b.ref));
  const ids = new Set(real.map((p) => p.id));
  for (const part of real) {
    const pkg = packageOf(d, part);
    if (!pkg) {
      out.push({ kind: "no-footprint", part: part.id, ref: part.ref });
      continue;
    }
    const at = placed.get(part.id);
    if (!at) out.push({ kind: "add-part", part: part.id, ref: part.ref });
    else if (at.footprint !== undefined && at.footprint !== pkg.footprint.name)
      out.push({ kind: "change-footprint", part: part.id, ref: part.ref, from: at.footprint, to: pkg.footprint.name });
  }
  for (const at of board?.placements ?? []) if (!ids.has(at.part)) out.push({ kind: "remove-part", part: at.part, ref: at.ref ?? "a part" });
  if (board) {
    const now = netPins(nl);
    const before = board.synced?.nets ?? {};
    const used = new Set([...board.tracks.map((t) => t.net), ...board.vias.map((v) => v.net), ...board.pours.map((p) => p.net)]);
    const taken = new Set<string>();
    for (const old of [...new Set([...Object.keys(before), ...used])].sort(byRef)) {
      if (old in now || old === "") continue;
      const pins = new Set(before[old] ?? []);
      let best: string | undefined;
      let bestShare = 0;
      for (const [name, list] of Object.entries(now)) {
        if (name in before || taken.has(name) || pins.size === 0) continue;
        const share = list.filter((p) => pins.has(p)).length / Math.max(pins.size, list.length);
        if (share > bestShare) [best, bestShare] = [name, share];
      }
      const copper = copperOn(board, old);
      if (best && bestShare >= 0.5) {
        taken.add(best);
        // With no copper on it there is nothing to carry, so a new name is not news.
        if (copper) out.push({ kind: "rename-net", from: old, to: best, copper });
      } else if (copper) out.push({ kind: "dead-net", net: old, copper });
    }
  }
  return out;
}

/** The space a footprint takes: its courtyard if it has one, else its pads. */
export function footprintBox(f: FootprintDef): Box {
  const b = emptyBox();
  for (const s of f.shapes) {
    if (s.layer !== "courtyard") continue;
    if (s.kind === "rect") grow(grow(b, [s.x1, s.y1]), [s.x2, s.y2]);
    else if (s.kind === "line") for (const p of s.pts) grow(b, p);
    else if (s.kind === "circle") grow(b, [s.cx, s.cy], s.r);
  }
  if (b.x1 === Infinity) for (const p of f.pads) grow(b, [p.x, p.y], Math.max(p.w, p.h) / 2 + 0.25);
  if (b.x1 === Infinity) grow(b, [0, 0], 1);
  return b;
}

export function outlineBox(board: Pick<Board, "outline">): Box {
  const b = emptyBox();
  for (const c of board.outline) grow(b, [c.x, c.y]);
  return b;
}

/**
 * The way a socket's opening faces in its own footprint, as a unit step along one axis: from its pads out through its
 * body, which is where a cable goes in on a side-entry socket. None for a socket a cable enters from above.
 */
export function mouthOf(f: FootprintDef): [number, number] | undefined {
  if (/vertical/i.test(f.name) || !f.pads.length) return undefined;
  const b = footprintBox(f);
  const vx = (b.x1 + b.x2) / 2 - f.pads.reduce((a, p) => a + p.x, 0) / f.pads.length;
  const vy = (b.y1 + b.y2) / 2 - f.pads.reduce((a, p) => a + p.y, 0) / f.pads.length;
  if (Math.max(Math.abs(vx), Math.abs(vy)) < 0.4) return undefined;
  return Math.abs(vx) > Math.abs(vy) ? [Math.sign(vx), 0] : [0, Math.sign(vy)];
}

/** How near the board's edge a socket has to be before it is turned to face it, mm. */
const FACE_WITHIN = 15;
/** Room kept between a socket's body and the edge it faces, mm. */
const EDGE_GAP = 0.5;
/** Room kept between a socket and a part that stops it short of the edge, for tracks to pass, mm. */
const PART_GAP = 1.5;

/**
 * Turns each of these sockets, where it sits near the board's edge, so its opening faces that edge (#933). A socket
 * turns about the middle of its body, and only where it then still clears every other part and stays on the board.
 */
function faceOut(d: ElectronicsDesign, board: Board, ids: Set<Id>): void {
  const parts = new Map(d.parts.map((p) => [p.id, p]));
  const edge = outlineBox(board);
  const poly = outlinePoints(board.outline);
  const boxAt = (at: Placement, own: Box): Box => {
    const t = turnedBox(own, at.rot);
    return { x1: at.x + t.x1, y1: at.y + t.y1, x2: at.x + t.x2, y2: at.y + t.y2 };
  };
  for (const at of board.placements) {
    const part = parts.get(at.part);
    if (!ids.has(at.part) || !part || at.side !== "top" || at.rot % 90 || !isSocket(d.defs[part.def]?.name)) continue;
    const f = packageOf(d, part)?.footprint;
    const mouth = f && mouthOf(f);
    if (!f || !mouth) continue;
    const own = footprintBox(f);
    const now = boxAt(at, own);
    const cx = (now.x1 + now.x2) / 2;
    const cy = (now.y1 + now.y2) / 2;
    // The nearest side of the board, and the way out through it.
    const sides: [number, [number, number]][] = [
      [cx - edge.x1, [-1, 0]],
      [edge.x2 - cx, [1, 0]],
      [cy - edge.y1, [0, -1]],
      [edge.y2 - cy, [0, 1]],
    ];
    sides.sort((a, b) => a[0] - b[0]);
    const [far, out] = sides[0]!;
    if (far > FACE_WITHIN) continue;
    const rot = [0, 90, 180, 270].find((r) => {
      const m = turn(mouth, r);
      return m[0] === out[0] && m[1] === out[1];
    });
    if (rot === undefined) continue;
    // Turned about the middle of its body, so it takes the same spot.
    const t = turnedBox(own, rot);
    const to = { ...at, rot, x: round(cx - (t.x1 + t.x2) / 2), y: round(cy - (t.y1 + t.y2) / 2) };
    const box = boxAt(to, own);
    const others = takenBoxes(d, { ...board, placements: board.placements.filter((p) => p !== at) });
    const clear = (b: Box) =>
      (
        [
          [b.x1, b.y1],
          [b.x2, b.y1],
          [b.x2, b.y2],
          [b.x1, b.y2],
        ] as [number, number][]
      ).every((c) => pointInPolygon(c, poly)) && !others.some((o) => b.x1 < o.x2 && o.x1 < b.x2 && b.y1 < o.y2 && o.y1 < b.y2);
    if (!clear(box)) continue;
    // Then out to the edge, as far as the way is clear, so a plug does not have to reach over the board.
    let step = 0;
    const moved = (n: number): Box => ({ x1: box.x1 + out[0] * n, y1: box.y1 + out[1] * n, x2: box.x2 + out[0] * n, y2: box.y2 + out[1] * n });
    const gap = (b: Box) => (out[0] ? (out[0] > 0 ? edge.x2 - b.x2 : b.x1 - edge.x1) : out[1] > 0 ? edge.y2 - b.y2 : b.y1 - edge.y1);
    while (gap(moved(step + 0.5)) >= EDGE_GAP && clear(moved(step + 0.5))) step += 0.5;
    // A part in the way stops it before the edge: then it keeps back from that part, so tracks still run between them
    // (the Robot HAT's Qwiic socket, slid up against the Pi header's pads, left a ground pin no way out).
    if (gap(moved(step)) > EDGE_GAP + 0.5) step = Math.max(0, step - PART_GAP);
    at.rot = rot;
    at.x = round(to.x + out[0] * step);
    at.y = round(to.y + out[1] * step);
  }
}

/** Room left between the parts and the board's edge, and between one cluster and the next, mm. */
const MARGIN = 3;
const GAP = 2;

/** How many nets each pair of clusters shares, leaving out the nets nearly everything is on (ground, the main rails). */
function ties(nl: Netlist, cl: Cluster[]): Map<number, number>[] {
  const of = new Map<Id, number>();
  cl.forEach((c, i) => c.placements.forEach((p) => of.set(p.part, i)));
  const out = cl.map(() => new Map<number, number>());
  for (const n of nl.nets) {
    const on = [...new Set(n.pins.flatMap((p) => (of.has(p.part) ? [of.get(p.part)!] : [])))];
    if (on.length < 2 || on.length > Math.max(3, cl.length / 2)) continue;
    for (const a of on) for (const b of on) if (a !== b) out[a]!.set(b, (out[a]!.get(b) ?? 0) + 1 / (on.length - 1));
  }
  return out;
}

/**
 * Applies a change list to the board. New parts go on the board (#933): on a board this push makes, every cluster is
 * set out close to the ones it joins and the board grows to hold them; on a board already there, each cluster takes
 * the first clear space inside the edge. Only what finds no room is set out in rows to the right of the board.
 * Returns a new design; the one passed in is not touched.
 */
export function applyChanges(d: ElectronicsDesign, changes: Change[], nl: Netlist = netlist(d)): ElectronicsDesign {
  if (changes.some(blocks)) return d;
  const made = !d.board;
  const board: Board = d.board ? structuredClone(d.board) : emptyBoard();
  // New parts of one schematic group land together, as one cluster (#774).
  const adds = changes.flatMap((c) => (c.kind === "add-part" ? [c.part] : []));
  const cl = clusters(d, adds, nl);
  // A piece that carries its own tracks (#1087) is set down whole: its copper lands with its parts, each track on
  // the net its pin is on here. Those parts are then left as they are, not turned to face the edge.
  const whole = new Set<Id>();
  const land = (item: Cluster, x1: number, y1: number) => {
    const dx = x1 - item.box.x1;
    const dy = y1 - item.box.y1;
    for (const at of item.placements) board.placements.push({ ...at, x: round(at.x + dx), y: round(at.y + dy) });
    if (!item.copper) return;
    const move = (p: P2): P2 => [round(p[0] + dx), round(p[1] + dy)];
    for (const t of item.copper.tracks) {
      const net = nl.of.get(t.pin);
      if (net) board.tracks.push({ id: eid("tr"), net, layer: t.layer, width: t.width, pts: t.pts.map(move), ...(t.arcs ? { arcs: [...t.arcs] } : {}) });
    }
    for (const v of item.copper.vias) {
      const net = nl.of.get(v.pin);
      if (net) board.vias.push({ id: eid("vi"), net, x: round(v.x + dx), y: round(v.y + dy), diameter: v.diameter, drill: v.drill });
    }
    for (const at of item.placements) whole.add(at.part);
  };
  const parked: Cluster[] = [];
  if (made && cl.length) {
    const t = ties(nl, cl);
    // A cluster with a socket a cable plugs into goes on the outside, which becomes the board's edge.
    const socket = new Set(d.parts.filter((p) => isSocket(d.defs[p.def]?.name)).map((p) => p.id));
    const boxes = arrange(
      cl.map((c, i): Piece => ({
        w: c.box.x2 - c.box.x1,
        h: c.box.y2 - c.box.y1,
        ties: t[i]!,
        ...(c.placements.some((p) => socket.has(p.part)) ? { edge: true } : {}),
      })),
      GAP,
    );
    const all = emptyBox();
    for (const b of boxes) grow(grow(all, [b.x1, b.y1]), [b.x2, b.y2]);
    const edge = outlineBox(board);
    const w = Math.max(edge.x2 - edge.x1, Math.ceil(all.x2 - all.x1 + 2 * MARGIN));
    const h = Math.max(edge.y2 - edge.y1, Math.ceil(all.y2 - all.y1 + 2 * MARGIN));
    board.outline = rectOutline(w, h);
    const dx = (w - (all.x2 - all.x1)) / 2 - all.x1;
    const dy = (h - (all.y2 - all.y1)) / 2 - all.y1;
    cl.forEach((c, i) => land(c, Math.round(boxes[i]!.x1 + dx), Math.round(boxes[i]!.y1 + dy)));
  } else if (cl.length) {
    const taken = takenBoxes(d, board);
    const edge = outlineBox(board);
    const poly = outlinePoints(board.outline);
    const inside = (p: [number, number]) => pointInPolygon(p, poly);
    for (const c of cl) {
      const w = c.box.x2 - c.box.x1;
      const h = c.box.y2 - c.box.y1;
      let found = false;
      // From the top left, a millimetre at a time.
      for (let y = edge.y2 - MARGIN - h; y >= edge.y1 + MARGIN && !found; y -= 1)
        for (let x = edge.x1 + MARGIN; x + w <= edge.x2 - MARGIN && !found; x += 1) {
          const box = { x1: x - GAP / 2, y1: y - GAP / 2, x2: x + w + GAP / 2, y2: y + h + GAP / 2 };
          if (taken.some((b) => box.x1 < b.x2 && b.x1 < box.x2 && box.y1 < b.y2 && b.y1 < box.y2)) continue;
          if (
            ![
              [x, y],
              [x + w, y],
              [x + w, y + h],
              [x, y + h],
            ].every((p) => inside(p as [number, number]))
          )
            continue;
          land(c, x, y);
          taken.push({ x1: x, y1: y, x2: x + w, y2: y + h });
          found = true;
        }
      if (!found) parked.push(c);
    }
  }
  // What landed on the board, not what is parked beside it, turns to face the edge it is near.
  const gone = new Set(parked.flatMap((c) => c.placements.map((p) => p.part)));
  faceOut(d, board, new Set(adds.filter((id) => !gone.has(id) && !whole.has(id))));
  const edge = outlineBox(board);
  // Rows start to the right of the board and of anything already parked there.
  let left = edge.x2 + 5;
  for (const p of board.placements) if (p.x > edge.x2) left = Math.max(left, p.x + 5);
  let x = left;
  let y = edge.y2;
  let rowH = 0;
  const wrap = Math.max(60, edge.x2 - edge.x1);
  for (const item of parked) {
    const w = item.box.x2 - item.box.x1 + 2;
    const h = item.box.y2 - item.box.y1 + 2;
    if (x + w > left + wrap && x > left) {
      x = left;
      y -= rowH;
      rowH = 0;
    }
    land(item, x + 1, y - 1 - (item.box.y2 - item.box.y1));
    x += w;
    rowH = Math.max(rowH, h);
  }
  for (const c of changes) {
    if (c.kind === "remove-part") {
      board.placements = board.placements.filter((p) => p.part !== c.part);
    } else if (c.kind === "change-footprint") {
      const at = board.placements.find((p) => p.part === c.part);
      if (at) at.footprint = c.to;
    } else if (c.kind === "rename-net") {
      for (const t of board.tracks) if (t.net === c.from) t.net = c.to;
      for (const v of board.vias) if (v.net === c.from) v.net = c.to;
      for (const p of board.pours) if (p.net === c.from) p.net = c.to;
      for (const k of board.classes) k.nets = k.nets.map((n) => (n === c.from ? c.to : n));
    }
  }
  // References and footprint names ride along so the board can name a part after it is gone from the schematic.
  const parts = new Map(d.parts.map((p) => [p.id, p]));
  for (const at of board.placements) {
    const part = parts.get(at.part);
    if (!part) continue;
    at.ref = part.ref;
    at.footprint = packageOf(d, part)?.footprint.name ?? at.footprint;
  }
  board.synced = { nets: netPins(nl) };
  return { ...d, board };
}

const round = (n: number) => Math.round(n * 100) / 100;

/** A new board's mounting holes (#983): M3, 3.5 mm in from the edge, with this much copper-free room round each. */
const HOLE = { drill: 3.2, inset: 3.5, clear: 3.5 };

/**
 * Screw holes for a board Push to PCB has just made (#983), so it can be fixed in a case: one near each corner, in
 * the first clear spot along either edge from it. When fewer than three corners find room, the board grows by a
 * hole's width all round and the holes go in the corners. A board with holes already is left as it is; a schematic's
 * own mounting hole parts are moved to those spots instead of adding holes (#998). Returns a new design.
 */
export function addMountingHoles(d: ElectronicsDesign): ElectronicsDesign {
  if (!d.board || d.board.holes.length || d.board.standard) return d;
  const board = structuredClone(d.board);
  // Mounting hole parts of the schematic's own go to the corners, where the holes would (#998); not among the parts.
  const own = new Set(d.parts.filter((p) => /mounting ?hole/i.test(d.defs[p.def]?.name ?? "")).map((p) => p.id));
  const parts = board.placements.filter((p) => own.has(p.part) && !p.locked);
  if (own.size && !parts.length) return d;
  mountingHoles(d, board, parts);
  return { ...d, board };
}

function mountingHoles(d: ElectronicsDesign, board: Board, parts: Placement[] = []): void {
  const find = () => {
    const taken = takenBoxes(d, { ...board, placements: board.placements.filter((p) => !parts.includes(p)) });
    const e = outlineBox(board);
    const clear = (x: number, y: number) =>
      !taken.some((b) => x + HOLE.clear > b.x1 && x - HOLE.clear < b.x2 && y + HOLE.clear > b.y1 && y - HOLE.clear < b.y2);
    const holes: [number, number][] = [];
    const [w, h] = [e.x2 - e.x1, e.y2 - e.y1];
    for (const [cx, cy, sx, sy] of [
      [e.x1, e.y1, 1, 1],
      [e.x2, e.y1, -1, 1],
      [e.x2, e.y2, -1, -1],
      [e.x1, e.y2, 1, -1],
    ] as const) {
      const x0 = cx + sx * HOLE.inset;
      const y0 = cy + sy * HOLE.inset;
      // Along each edge from the corner, a millimetre at a time, at most a third of the side.
      for (let k = 0; k <= Math.max(w, h) / 3; k += 1) {
        const at = (
          [
            [x0 + sx * k, y0],
            [x0, y0 + sy * k],
          ] as [number, number][]
        ).find(([x, y]) => k <= (x === x0 ? h : w) / 3 && clear(x, y) && holes.every(([hx, hy]) => Math.hypot(hx - x, hy - y) > 2 * HOLE.clear));
        if (at) {
          holes.push(at);
          break;
        }
      }
    }
    return holes;
  };
  let holes = find();
  if (holes.length < 3) {
    const grow = 2 * HOLE.clear;
    const e = outlineBox(board);
    board.outline = rectOutline(e.x2 - e.x1 + 2 * grow, e.y2 - e.y1 + 2 * grow);
    for (const at of board.placements) {
      at.x = round(at.x - e.x1 + grow);
      at.y = round(at.y - e.y1 + grow);
    }
    holes = find();
  }
  if (parts.length) holes.slice(0, parts.length).forEach(([x, y], i) => Object.assign(parts[i]!, { x: round(x), y: round(y) }));
  else for (const [x, y] of holes) board.holes.push({ id: eid("ho"), x: round(x), y: round(y), drill: HOLE.drill });
}

/** What is already on the board, as boxes a new part must keep off: parts, tracks, vias, holes and keep-outs. */
function takenBoxes(d: ElectronicsDesign, board: Board): Box[] {
  const out: Box[] = [];
  const parts = new Map(d.parts.map((p) => [p.id, p]));
  const host = board.standard?.host;
  for (const at of board.placements) {
    const part = parts.get(at.part);
    const pkg = part && packageOf(d, part);
    if (pkg && at.part === host) {
      // The host's connector is drawn as big as the board under it: only its pins are in the way (#954).
      for (const pad of pkg.footprint.pads) {
        const [x, y] = placeOnBoard([pad.x, pad.y], at);
        const r = Math.max(pad.w, pad.h) / 2 + 0.25;
        out.push({ x1: x - r, y1: y - r, x2: x + r, y2: y + r });
      }
      continue;
    }
    const b = turnedBox(pkg ? footprintBox(pkg.footprint) : { x1: -1, y1: -1, x2: 1, y2: 1 }, at.rot);
    out.push({ x1: at.x + b.x1, y1: at.y + b.y1, x2: at.x + b.x2, y2: at.y + b.y2 });
  }
  for (const t of board.tracks)
    for (let i = 1; i < t.pts.length; i += 1) {
      const [a, b] = [t.pts[i - 1]!, t.pts[i]!];
      out.push({
        x1: Math.min(a[0], b[0]) - t.width / 2,
        y1: Math.min(a[1], b[1]) - t.width / 2,
        x2: Math.max(a[0], b[0]) + t.width / 2,
        y2: Math.max(a[1], b[1]) + t.width / 2,
      });
    }
  for (const v of board.vias) out.push({ x1: v.x - v.diameter / 2, y1: v.y - v.diameter / 2, x2: v.x + v.diameter / 2, y2: v.y + v.diameter / 2 });
  for (const h of board.holes)
    out.push({ x1: h.x - (h.pad ?? h.drill) / 2, y1: h.y - (h.pad ?? h.drill) / 2, x2: h.x + (h.pad ?? h.drill) / 2, y2: h.y + (h.pad ?? h.drill) / 2 });
  for (const k of board.keepouts) {
    const b = emptyBox();
    for (const p of k.outline) grow(b, p);
    out.push(b);
  }
  return out;
}

/** A footprint's space turned by `rot` degrees (a quarter turn at a time; other angles take the turned square). */
export function turnedBox(b: Box, rot: number): Box {
  const r = ((Math.round(rot / 90) % 4) + 4) % 4;
  if (rot % 90) {
    const m = Math.max(Math.abs(b.x1), Math.abs(b.x2), Math.abs(b.y1), Math.abs(b.y2)) * Math.SQRT2;
    return { x1: -m, y1: -m, x2: m, y2: m };
  }
  if (r === 0) return b;
  if (r === 1) return { x1: -b.y2, y1: b.x1, x2: -b.y1, y2: b.x2 };
  if (r === 2) return { x1: -b.x2, y1: -b.y2, x2: -b.x1, y2: -b.y1 };
  return { x1: b.y1, y1: -b.x2, x2: b.y2, y2: -b.x1 };
}

/** The schematic group each part is in, by part id. */
export function partGroups(d: ElectronicsDesign): Map<Id, SchGroup> {
  const out = new Map<Id, SchGroup>();
  for (const sheet of d.sheets) {
    const partOf = new Map(sheet.symbols.map((y) => [y.id, y.part]));
    for (const g of sheet.groups ?? []) for (const m of g.members) if (partOf.has(m) && !out.has(partOf.get(m)!)) out.set(partOf.get(m)!, g);
  }
  return out;
}

/** Every part of the groups the given parts are in, with the given ones that are in none (#774). */
export function pickGroups(d: ElectronicsDesign, ids: Id[]): Id[] {
  const groups = partGroups(d);
  const want = new Set(ids.flatMap((id) => (groups.has(id) ? [groups.get(id)!.id] : [])));
  return [...new Set([...ids, ...[...groups].filter(([, g]) => want.has(g.id)).map(([part]) => part)])];
}

/**
 * Outlines round groups' footprints on the board (#774): every group whose parts are all picked, and, so a fresh push
 * shows which cluster is which, every group while the board has no track yet or the group is still parked beside it.
 * A group needs two parts on the board.
 */
export function boardGroups(d: ElectronicsDesign, selected: ReadonlySet<Id>): { id: Id; name: string; box: Box; picked: boolean }[] {
  const board = d.board;
  if (!board) return [];
  const parts = new Map(d.parts.map((p) => [p.id, p]));
  const edge = outlineBox(board);
  const by = new Map<Id, { g: SchGroup; at: Placement[] }>();
  const groups = partGroups(d);
  for (const at of board.placements) {
    const g = groups.get(at.part);
    if (g) by.set(g.id, { g, at: [...(by.get(g.id)?.at ?? []), at] });
  }
  const out: { id: Id; name: string; box: Box; picked: boolean }[] = [];
  for (const { g, at } of by.values()) {
    if (at.length < 2) continue;
    const box = emptyBox();
    for (const p of at) {
      const part = parts.get(p.part);
      const pkg = part && packageOf(d, part);
      const b = turnedBox(pkg ? footprintBox(pkg.footprint) : { x1: -1, y1: -1, x2: 1, y2: 1 }, p.rot);
      grow(grow(box, [p.x + b.x1, p.y + b.y1]), [p.x + b.x2, p.y + b.y2]);
    }
    const picked = at.every((p) => selected.has(p.part));
    const parked = box.x1 > edge.x2 || box.x2 < edge.x1 || box.y1 > edge.y2 || box.y2 < edge.y1;
    if (picked || parked || !board.tracks.length)
      out.push({ id: g.id, name: g.name, box: { x1: box.x1 - 0.5, y1: box.y1 - 0.5, x2: box.x2 + 0.5, y2: box.y2 + 0.5 }, picked });
  }
  return out;
}

interface Cluster {
  /** The group's name, or none for a part on its own. */
  name?: string;
  /** Placements round the cluster's own origin. */
  placements: Placement[];
  box: Box;
  /** The piece's own tracks, in the placements' millimetres, when its layout guide places every one of its parts. */
  copper?: BlockCopper;
}

/**
 * New parts set out for the board: each group's parts together, a block's on its layout guide where it has one and
 * packed close where not, and every other part on its own (#774). In reference order of each cluster's first part.
 */
export function clusters(d: ElectronicsDesign, ids: Id[], nl?: Netlist): Cluster[] {
  const parts = new Map(d.parts.map((p) => [p.id, p]));
  const groups = partGroups(d);
  const buckets = new Map<string, Id[]>();
  for (const id of ids) {
    const g = groups.get(id);
    const k = g ? `g:${g.id}` : `p:${id}`;
    buckets.set(k, [...(buckets.get(k) ?? []), id]);
  }
  const out: (Cluster & { first: string })[] = [];
  for (const [k, members] of buckets) {
    const g = k.startsWith("g:") ? groups.get(members[0]!) : undefined;
    const items = members.flatMap((id) => {
      const part = parts.get(id);
      const pkg = part && packageOf(d, part);
      return part && pkg ? [{ part, pkg, box: footprintBox(pkg.footprint) }] : [];
    });
    if (!items.length) continue;
    items.sort((a, b) => byRef(a.part.ref, b.part.ref));
    const placements: Placement[] = [];
    const box = emptyBox();
    const put = (it: (typeof items)[number], x: number, y: number, rot: number) => {
      placements.push({ part: it.part.id, ref: it.part.ref, x: round(x), y: round(y), rot, side: "top", footprint: it.pkg.footprint.name });
      const t = turnedBox(it.box, rot);
      grow(grow(box, [x + t.x1, y + t.y1]), [x + t.x2, y + t.y2]);
    };
    const guide = g?.block?.layout;
    let rest = guide ? items.filter((it) => !guide[it.part.id]) : items;
    for (const it of items) {
      const spot = guide?.[it.part.id];
      if (spot) put(it, spot.x, spot.y, spot.rot);
    }
    // A chip with many pins sits in the middle with the rest round it, each by the pins it joins (#998).
    if (!guide && rest.length > 1) {
      const ring = ringRound(d, rest, (nl ??= netlist(d)));
      if (ring) {
        for (const [it, [x, y]] of ring) put(it, x, y, 0);
        rest = [];
      }
    }
    // The rest in rows about as wide as they are tall, under what the guide placed.
    const area = rest.reduce((a, it) => a + (it.box.x2 - it.box.x1 + 1) * (it.box.y2 - it.box.y1 + 1), 0);
    const widest = Math.max(0, ...rest.map((it) => it.box.x2 - it.box.x1 + 1));
    const rowW = Math.max(widest, Math.sqrt(area) * 1.4);
    let cx = box.x1 === Infinity ? 0 : box.x1;
    let cy = box.y1 === Infinity ? 0 : box.y1 - 1;
    const startX = cx;
    let h = 0;
    for (const it of rest) {
      const w = it.box.x2 - it.box.x1 + 1;
      if (cx + w > startX + rowW && cx > startX) {
        cx = startX;
        cy -= h;
        h = 0;
      }
      put(it, cx - it.box.x1, cy - it.box.y2, 0);
      cx += w;
      h = Math.max(h, it.box.y2 - it.box.y1 + 1);
    }
    // Room above for the group's name.
    if (g) box.y2 += 2;
    // Its own copper comes too, when the guide placed every part of the piece and all of them are new to the board.
    const all =
      g?.block?.copper && guide && items.every((it) => guide[it.part.id]) && g.block.copper.tracks.every((t) => guide[t.pin.slice(0, t.pin.indexOf(":"))]);
    out.push({ ...(g ? { name: g.name } : {}), placements, box, first: items[0]!.part.ref, ...(all ? { copper: g!.block!.copper } : {}) });
  }
  return out.sort((a, b) => byRef(a.first, b.first)).map(({ first: _f, ...c }) => c);
}

/** A part with this many pads or more, this close together (mm), is the hub of its cluster, and the rest sit round it (#998). */
const HUB = 20;
const FINE = 0.5;
/** Room left round a hub for its tracks to fan out, mm, and between the parts round it, so tracks pass. */
const FAN = 2.5;
const RING_GAP = 3;
/** Millimetres of row a pin that has to get out past it counts as, when a part with no pins of its own picks a side. */
const EXIT = 3;

type Item = { part: Part; pkg: PackageChoice; box: Box };

/**
 * Sets a cluster out round its hub, the part with the most pads, when that is a fine-pitch chip (#998): the hub in the middle with room round it for
 * its tracks to fan out, and each other part on the side of the hub where the pins it joins are, in a row along it
 * in the order of those pins. A part that joins none of the hub's own pins takes the side with the fewest of the
 * hub's pins that leave the cluster, so the way out stays open. Where each goes, by item. None: no hub.
 */
function ringRound(d: ElectronicsDesign, items: Item[], nl: Netlist): Map<Item, P2> | undefined {
  const hub = items.reduce((a, b) => (b.pkg.footprint.pads.length > a.pkg.footprint.pads.length ? b : a));
  const hp = hub.pkg.footprint.pads;
  if (hp.length < HUB) return undefined;
  // Only a fine-pitch chip: wider pins leave room between them, and their blocks set out well in rows.
  let pitch = Infinity;
  for (let i = 0; i < hp.length; i += 1)
    for (let j = i + 1; j < hp.length; j += 1)
      if (hp[i]!.number !== hp[j]!.number) pitch = Math.min(pitch, Math.hypot(hp[i]!.x - hp[j]!.x, hp[i]!.y - hp[j]!.y));
  if (pitch > FINE + 1e-6) return undefined;
  const ids = new Set(items.map((it) => it.part.id));
  const netsOf = (it: Item) => padNets(d, it.part, it.pkg, nl);
  const hubNets = netsOf(hub);
  const pads = hub.pkg.footprint.pads.flatMap((p) => (hubNets.has(p.number) ? [{ at: [p.x, p.y] as P2, net: hubNets.get(p.number)! }] : []));
  const nets = new Map(nl.nets.map((n) => [n.name, n]));
  // Rails and ground join nearly everything: they say nothing about where a part belongs.
  const rail = (n: string) => new Set(nets.get(n)?.pins.map((p) => p.part)).size > 4;
  const b = hub.box;
  const [cx, cy] = [(b.x1 + b.x2) / 2, (b.y1 + b.y2) / 2];
  const sideOf = ([x, y]: P2) => (Math.abs(x - cx) * (b.y2 - b.y1) > Math.abs(y - cy) * (b.x2 - b.x1) ? (x > cx ? 1 : 3) : y > cy ? 0 : 2);
  // How many of the hub's pins on each side (top, right, bottom, left) have a net that leaves the cluster.
  const exits = [0, 0, 0, 0];
  for (const p of pads) if (nets.get(p.net)?.pins.some((q) => !ids.has(q.part))) exits[sideOf(p.at)]! += 1;
  const sides: { it: Item; along: number }[][] = [[], [], [], []];
  const loose: Item[] = [];
  for (const it of items) {
    if (it === hub) continue;
    const mine = new Set(netsOf(it).values());
    const near = pads.filter((p) => mine.has(p.net) && !rail(p.net));
    const all = near.length ? near : pads.filter((p) => mine.has(p.net) && !groundName(p.net));
    const mx = all.reduce((a, p) => a + p.at[0], 0) / (all.length || 1);
    const my = all.reduce((a, p) => a + p.at[1], 0) / (all.length || 1);
    // A part on pins all round (a rail's decoupling capacitor) belongs on no side more than another.
    if (!all.length || (Math.abs(mx - cx) < (b.x2 - b.x1) / 4 && Math.abs(my - cy) < (b.y2 - b.y1) / 4)) {
      loose.push(it);
      continue;
    }
    const side = sideOf([mx, my]);
    sides[side]!.push({ it, along: side % 2 ? my : mx });
  }
  // Each goes where the row is shortest, counting a few millimetres for every pin on that side that has to get out past it.
  const taken = (side: number) =>
    EXIT * exits[side]! + sides[side]!.reduce((a, r) => a + (side % 2 ? r.it.box.y2 - r.it.box.y1 : r.it.box.x2 - r.it.box.x1) + RING_GAP, 0);
  for (const it of loose) {
    const side = [0, 1, 2, 3].sort((x, y) => taken(x) - taken(y))[0]!;
    sides[side]!.push({ it, along: side % 2 ? cy : cx });
  }
  const out = new Map<Item, P2>([[hub, [0, 0]]]);
  const clear = (it: Item, x: number, y: number) =>
    ![...out].some(([o, [px, py]]) => {
      const g = o === hub ? FAN : RING_GAP;
      return x + it.box.x1 < px + o.box.x2 + g && px + o.box.x1 < x + it.box.x2 + g && y + it.box.y1 < py + o.box.y2 + g && py + o.box.y1 < y + it.box.y2 + g;
    });
  // Each part as near the middle of its pins as it can get: slid along its side, or a row further out, whichever is
  // the shorter way from where it wants to be. Those tied to pins go down first, then the rest.
  sides.forEach((row, side) => row.forEach((r) => ((r as { side?: number }).side = side)));
  const order = sides.flat().sort((p, q) => Number(loose.includes(p.it)) - Number(loose.includes(q.it)));
  for (const { it, along, side } of order as { it: Item; along: number; side: number }[]) {
    const depth = side % 2 ? it.box.x2 - it.box.x1 : it.box.y2 - it.box.y1;
    let best: P2 | undefined;
    let cost = Infinity;
    for (let level = 0; level < 5; level += 1)
      for (let k = 0; k <= 80; k += 1) {
        const shift = (k % 2 ? -1 : 1) * Math.ceil(k / 2) * 0.5;
        const c = Math.abs(shift) + 4 * level;
        if (c >= cost) continue;
        const out1 = FAN + level * (depth + RING_GAP);
        const s1 = along + shift;
        const x = side === 1 ? b.x2 + out1 - it.box.x1 : side === 3 ? b.x1 - out1 - it.box.x2 : s1 - (it.box.x1 + it.box.x2) / 2;
        const y = side === 0 ? b.y2 + out1 - it.box.y1 : side === 2 ? b.y1 - out1 - it.box.y2 : s1 - (it.box.y1 + it.box.y2) / 2;
        if (clear(it, x, y)) {
          best = [x, y];
          cost = c;
        }
      }
    out.set(it, best ?? [b.x2 + 40, 0]);
  }
  return out;
}

/** Each pad's net on a part, by pad number. */
function padNets(d: ElectronicsDesign, part: Part, pkg: PackageChoice, nl: Netlist): Map<string, string> {
  const out = new Map<string, string>();
  for (const pin of d.defs[part.def]?.symbol.pins ?? []) {
    const net = nl.of.get(pinKey(part.id, pin.number));
    if (net) for (const pad of padsOfPin(pkg, pin.number)) out.set(pad, net);
  }
  return out;
}

const groundName = (n: string) => /^(GND|GROUND|VSS|0V)$/i.test(n.replace(/^.*[./]/, ""));

/** Pushes the schematic to the board in one go: the list, then the result. */
export function pushToBoard(d: ElectronicsDesign): { design: ElectronicsDesign; changes: Change[] } {
  const nl = netlist(d);
  const changes = boardChanges(d, nl);
  return { design: applyChanges(d, changes, nl), changes };
}
