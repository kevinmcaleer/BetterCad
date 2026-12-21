/**
 * The robot checks (#945): mistakes a beginner cannot know to look for. A track too thin for the current its block
 * states, a decoupling capacitor far from its chip, a cable socket in the middle of the board, and a board that
 * drives motors or servos with no way to screw it down. All are warnings: the board can be made, it just may not work well.
 */
import type { BoardPad } from "../board";
import { ampsPoints, ampsText, netAmps, widthFor } from "../amps";
import { eid, isSocket, type ElectronicsDesign, type Id, type P2, type Track } from "../model";
import { netlist, type Netlist } from "../nets";
import { trackPath } from "../trackArcs";
import { copperOf, edgeGap, edgeLoops, type Copper, type Solid } from "./copper";
import { blockers } from "./route";
import { boardPads } from "../board";

/** A decoupling capacitor further than this from the pin it steadies does little: a rule of thumb, mm. */
export const CAP_REACH = 15;
/** The biggest capacitor taken for a decoupling one, farads: bigger ones are bulk storage and can sit further off. */
export const CAP_MOST = 22e-6;
/** The biggest capacitor outside a block taken for a decoupling one, farads. */
export const CAP_SMALL = 1e-6;
/** A board smaller than this each way is a breakout that solders or plugs in, and needs no screws, mm. */
export const HOLES_FROM = 30;
/** A cable socket further than this from every edge is hard to plug in, mm. */
export const EDGE_REACH = 15;
const GROUND = /^(GND|GROUND|VSS|0V|AGND|PGND)$/i;
/** How long a track may stay thin where it meets a pad too fine for the full width, mm. A rule of thumb for 1 oz copper. */
export const NECK_MOST = 3;
/** The neck Widen leaves at a pad the full width cannot reach, mm. */
const NECK = 1.5;

const lengthOf = (pts: P2[]): number => pts.slice(1).reduce((n, b, i) => n + Math.hypot(b[0] - pts[i]![0], b[1] - pts[i]![1]), 0);

const mm = (n: number): string => `${Math.round(n * 100) / 100} mm`;

/** A capacitor's value in farads, from "100 nF" or "4.7 µF". */
export function farads(value: string): number | null {
  const m = /(\d+(?:\.\d+)?)\s*([pnuµμm]?)F/i.exec(value);
  if (!m) return null;
  const scale: Record<string, number> = { p: 1e-12, n: 1e-9, u: 1e-6, µ: 1e-6, μ: 1e-6, m: 1e-3, "": 1 };
  return Number(m[1]) * (scale[m[2]!.toLowerCase()] ?? scale[m[2]!] ?? 1);
}

/** The width a track needs for the current on its net, or 0 when it is wide enough or no block states one. */
function thin(
  d: ElectronicsDesign,
  nl: Netlist,
  pads: BoardPad[] = boardPads(d, nl),
): { net: string; need: number; amps: number; from: string; tracks: Id[]; width: number; at: P2 }[] {
  const board = d.board!;
  const out = [];
  for (const [net, a] of netAmps(d, nl)) {
    // The blocks' figures are for the 1 oz copper every stack here has, on an outer layer.
    const need = widthFor(a.amps);
    // A short thin stretch that ends on one of the net's pads is a neck: the track narrows to reach a fine pin.
    const ends = pads.filter((x) => x.net === net).map((x) => x.at);
    const neck = (t: Track) =>
      !t.arcs?.length &&
      lengthOf(t.pts) <= NECK_MOST + 1e-6 &&
      [t.pts[0]!, t.pts[t.pts.length - 1]!].some((e) => ends.some((x) => Math.hypot(x[0] - e[0], x[1] - e[1]) < 1e-3));
    const tracks = board.tracks.filter((t) => t.net === net && t.width < need - 1e-6 && !neck(t));
    if (tracks.length) out.push({ net, need, ...a, tracks: tracks.map((t) => t.id), width: Math.min(...tracks.map((t) => t.width)), at: tracks[0]!.pts[0]! });
  }
  return out;
}

export interface RobotFinding {
  rule: "track-amps" | "cap-far" | "connector-inside" | "no-holes";
  key: string;
  text: string;
  fix: string;
  at?: P2;
  parts: Id[];
}

/** What the robot checks find on a board. `off` names parts that are off the board, which have a line of their own. */
export function robotChecks(
  d: ElectronicsDesign,
  nl: Netlist,
  pads: BoardPad[],
  yards: { part: Id; ref: string; solid: Solid; at: P2 }[],
  loops: P2[][],
): RobotFinding[] {
  const board = d.board;
  if (!board) return [];
  const out: RobotFinding[] = [];

  for (const t of thin(d, nl))
    out.push({
      rule: "track-amps",
      key: t.net,
      text: `${t.tracks.length === 1 ? "A track" : "Tracks"} on ${t.net} ${t.tracks.length === 1 ? "is" : "are"} ${mm(t.width)} wide. ${t.from} carries up to ${ampsText(t.amps)}, which needs ${mm(t.need)}.`,
      fix: "Widen them, so they do not get hot. Widen them does it where there is room.",
      at: t.at,
      parts: [],
    });

  // A small capacitor from a chip's supply to ground belongs beside the supply pin.
  const parts = new Map(d.parts.map((p) => [p.id, p]));
  const supplyPads = new Map<string, BoardPad[]>();
  // Ground by its name, or by a chip's own ground pin being on it (a protection chip's ground is the cell's minus).
  const grounds = new Set(
    nl.nets.filter((n) => GROUND.test(n.name.replace(/^.*[./]/, "")) || n.pins.some((p) => /^U\d/i.test(p.ref) && GROUND.test(p.name))).map((n) => n.name),
  );
  for (const n of nl.nets) {
    if (grounds.has(n.name)) continue;
    const pins = new Set(n.pins.filter((p) => /^U\d/i.test(p.ref) && p.type === "power_in").map((p) => `${p.part}:${p.pin}`));
    if (!pins.size) continue;
    supplyPads.set(
      n.name,
      pads.filter((p) => p.net === n.name && pins.has(`${p.part}:${p.pad.number}`)),
    );
  }
  // A capacitor inside a block steadies that block's own chip, not another block's on the same supply.
  const blockOf = new Map<Id, string>();
  for (const sheet of d.sheets)
    for (const g of sheet.groups ?? []) if (g.block) for (const y of sheet.symbols) if (g.members.includes(y.id)) blockOf.set(y.part, g.id);
  const byPart = new Map<Id, BoardPad[]>();
  for (const p of pads) byPart.set(p.part, [...(byPart.get(p.part) ?? []), p]);
  for (const [id, own] of byPart) {
    const part = parts.get(id);
    if (!part || !/^C\d/i.test(part.ref) || own.length !== 2) continue;
    const f = farads(part.value);
    // Outside a block there is no telling which chip a big capacitor is for, so only the small ones are looked at.
    if (f === null || f > (blockOf.has(id) ? CAP_MOST : CAP_SMALL) + 1e-12) continue;
    const hot = own.find((p) => supplyPads.has(p.net));
    const cold = own.find((p) => p !== hot);
    if (!hot || !cold || !grounds.has(cold.net)) continue;
    const chips = supplyPads.get(hot.net)!.filter((c) => blockOf.get(c.part) === blockOf.get(id));
    if (!chips.length) continue;
    const near = chips.map((c) => ({ c, far: Math.hypot(c.at[0] - hot.at[0], c.at[1] - hot.at[1]) })).sort((a, b) => a.far - b.far)[0]!;
    if (near.far <= CAP_REACH) continue;
    out.push({
      rule: "cap-far",
      key: part.ref,
      text: `${part.ref} (${part.value}) is ${mm(Math.round(near.far))} from ${near.c.ref} pin ${near.c.pad.number}, the supply pin it steadies.`,
      fix: `Move ${part.ref} right beside ${near.c.ref}, within ${CAP_REACH} mm of that pin. Far away it does little.`,
      at: hot.at,
      parts: [id, near.c.part],
    });
  }

  // Sockets a cable goes into, and somewhere to put screws.
  for (const y of yards) {
    const part = parts.get(y.part);
    const name = part && d.defs[part.def]?.name;
    if (!name || !isSocket(name)) continue;
    const far = edgeGap(y.solid, loops);
    if (!(far > EDGE_REACH) || far === Infinity) continue;
    out.push({
      rule: "connector-inside",
      key: y.ref,
      text: `${y.ref} is a socket for a cable, and it is ${mm(Math.round(far))} from the board's edge.`,
      fix: "Move it to an edge, with its opening facing out, so the plug can reach it.",
      at: y.at,
      parts: [y.part],
    });
  }
  const mount = board.holes.length > 0 || pads.some((p) => /mount/i.test(d.defs[parts.get(p.part)?.def ?? ""]?.name ?? ""));
  const xs = board.outline.map((c) => c.x);
  const ys = board.outline.map((c) => c.y);
  const big = Math.max(...xs) - Math.min(...xs) >= HOLES_FROM && Math.max(...ys) - Math.min(...ys) >= HOLES_FROM;
  // Only a board that drives something: one with a block that states a current, such as a motor driver or servo headers.
  const drives = ampsPoints(d, nl).some((p) => p.kind !== "power-out");
  if (!mount && yards.length && big && drives)
    out.push({
      rule: "no-holes",
      key: "board",
      text: "The board has no mounting holes, so nothing holds it in a case or on a chassis.",
      fix: "Add a hole near each corner with the Hole tool. 3.2 mm takes an M3 screw.",
      parts: [],
    });
  return out;
}

/**
 * Puts the nets that carry a stated current in net classes as wide as each needs, so the route tools lay
 * their tracks at that width from the start. Nets already in a class are left to it. The class is "Power", made if
 * the board has none of that name.
 */
export function classForAmps(d: ElectronicsDesign, nl: Netlist = netlist(d)): ElectronicsDesign {
  const board = d.board;
  if (!board) return d;
  const taken = new Set(board.classes.flatMap((c) => c.nets));
  const nets = [...netAmps(d, nl)]
    .map(([net, a]) => ({ net, need: widthFor(a.amps) }))
    .filter((n) => !taken.has(n.net) && n.need > board.rules.trackWidth + 1e-6);
  if (!nets.length) return d;
  // One class for each width, so a motor's 0.4 mm lead is not routed at the 1 mm its supply needs. The widest is
  // "Power"; the others carry their width in the name.
  const widest = Math.max(...nets.map((n) => n.need));
  let classes = board.classes;
  for (const need of [...new Set(nets.map((n) => n.need))].sort((a, b) => b - a)) {
    const mine = nets.filter((n) => n.need === need).map((n) => n.net);
    const name = need === widest ? "Power" : `Power, ${need} mm`;
    const has = classes.find((c) => c.name.toLowerCase() === name.toLowerCase());
    classes = has
      ? classes.map((c) => (c.id === has.id ? { ...c, nets: [...c.nets, ...mine], trackWidth: Math.max(c.trackWidth, need) } : c))
      : [...classes, { id: eid("nc"), name, nets: mine, trackWidth: need, clearance: board.rules.clearance }];
  }
  return { ...d, board: { ...board, classes } };
}

/**
 * Widens every track that is thin for its net's current to the width it needs, where the wider track still keeps its
 * clearances. Tracks with no room are left as they are. `left` counts those.
 */
export function widenForAmps(d: ElectronicsDesign, nl: Netlist = netlist(d)): { design: ElectronicsDesign; widened: number; left: number } {
  const board = d.board;
  if (!board) return { design: d, widened: 0, left: 0 };
  const want = new Map<Id, number>();
  for (const t of thin(d, nl)) for (const id of t.tracks) want.set(id, t.need);
  if (!want.size) return { design: d, widened: 0, left: 0 };
  const copper: Copper[] = copperOf(d, boardPads(d, nl));
  const loops = edgeLoops(board);
  let widened = 0;
  const pads = boardPads(d, nl);
  const tracks = board.tracks.flatMap((t): Track[] => {
    const width = want.get(t.id);
    if (!width) return [t];
    const others = copper.filter((c) => c.id !== t.id);
    const fits = (pts: P2[]) => !blockers(board, others, loops, { net: t.net, layers: [t.layer], pts, width }).length;
    // What is widened is copper the next track has to clear at its new width.
    const grown = (pts: P2[]) =>
      copper.push({ kind: "track", net: t.net, layers: [t.layer], id: `${t.id}+`, what: `a track on ${t.net}`, at: pts[0]!, pts, r: width / 2 });
    if (fits(trackPath(t))) {
      widened += 1;
      grown(trackPath(t));
      return [{ ...t, width }];
    }
    if (t.arcs?.length) return [t];
    // No room for all of it: widen what has room, and leave a short neck where an end meets one of the net's pads.
    const ends = pads.filter((x) => x.net === t.net).map((x) => x.at);
    const onPad = (e: P2) => ends.some((x) => Math.hypot(x[0] - e[0], x[1] - e[1]) < 1e-3);
    const pts = [...t.pts];
    const cut = (at: number, from: P2, to: P2): P2 | null => {
      const len = Math.hypot(to[0] - from[0], to[1] - from[1]);
      if (len <= NECK + 0.5) return null;
      const m: P2 = [
        Math.round((from[0] + ((to[0] - from[0]) * NECK) / len) * 1000) / 1000,
        Math.round((from[1] + ((to[1] - from[1]) * NECK) / len) * 1000) / 1000,
      ];
      pts.splice(at, 0, m);
      return m;
    };
    const head = onPad(pts[0]!) ? cut(1, pts[0]!, pts[1]!) : null;
    const tail = onPad(pts[pts.length - 1]!) ? cut(pts.length - 1, pts[pts.length - 1]!, pts[pts.length - 2]!) : null;
    const pieces: Track[] = [];
    let any = false;
    pts.slice(1).forEach((b2, i) => {
      const a2 = pts[i]!;
      const isNeck = (i === 0 && !!head) || (i === pts.length - 2 && !!tail);
      const wide = !isNeck && fits([a2, b2]);
      any ||= wide;
      if (wide) grown([a2, b2]);
      const last = pieces[pieces.length - 1];
      const w = wide ? width : t.width;
      if (last && last.width === w) last.pts.push(b2);
      else pieces.push({ id: pieces.length ? eid("t") : t.id, net: t.net, layer: t.layer, width: w, pts: [a2, b2] });
    });
    if (!any) return [t];
    widened += 1;
    return pieces;
  });
  return { design: widened ? { ...d, board: { ...board, tracks } } : d, widened, left: want.size - widened };
}
