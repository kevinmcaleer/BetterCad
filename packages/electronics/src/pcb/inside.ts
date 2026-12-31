import { boardPads, type BoardPad } from "../board";
import type { ElectronicsDesign, Id, P2, Track, Via } from "../model";
import { netlist, type Netlist } from "../nets";

const near = (a: P2, b: P2, r: number) => Math.hypot(a[0] - b[0], a[1] - b[1]) <= r + 1e-6;
/** How far from a pad's middle a track may end and still be on it: half its longer side. */
const reach = (p: BoardPad) => Math.max(p.pad.w, p.pad.h) / 2;
const onPad = (p: BoardPad, at: P2, layer?: Track["layer"]) =>
  near(p.centre ?? p.at, at, reach(p)) && (layer === undefined || p.pad.drill !== undefined || layer === p.side);

/**
 * The copper that belongs to a set of parts (#1087): the tracks and vias that run only between those parts' own pads.
 * Tracks and vias of one net that touch end to end are one run; a run belongs to the parts when it reaches at least
 * one of their pads and no pad of any other part. So a piece moved on the board takes its inside tracks with it, and
 * a track that leaves the piece for another part stays where it is.
 */
export function insideCopper(d: ElectronicsDesign, parts: Iterable<Id>, nl: Netlist = netlist(d)): Id[] {
  const board = d.board;
  const mine = new Set(parts);
  if (!board || !mine.size || (!board.tracks.length && !board.vias.length)) return [];
  const pads = boardPads(d, nl);
  type Piece = { id: Id; net: string; ends: { at: P2; layer?: Track["layer"] }[]; width: number };
  const pieces: Piece[] = [
    ...board.tracks
      .filter((t) => t.pts.length > 1)
      .map((t: Track) => ({ id: t.id, net: t.net, ends: [t.pts[0]!, t.pts.at(-1)!].map((at) => ({ at, layer: t.layer })), width: t.width })),
    ...board.vias.map((v: Via) => ({ id: v.id, net: v.net, ends: [{ at: [v.x, v.y] as P2 }], width: v.diameter })),
  ];
  // Join pieces of one net whose ends meet.
  const root = new Map<Id, Id>(pieces.map((p) => [p.id, p.id]));
  const find = (id: Id): Id => {
    let r = id;
    while (root.get(r) !== r) r = root.get(r)!;
    root.set(id, r);
    return r;
  };
  const byNet = new Map<string, Piece[]>();
  for (const p of pieces) byNet.set(p.net, [...(byNet.get(p.net) ?? []), p]);
  for (const group of byNet.values())
    for (let i = 0; i < group.length; i += 1)
      for (let j = i + 1; j < group.length; j += 1) {
        const a = group[i]!;
        const b = group[j]!;
        const meet = a.ends.some((x) =>
          b.ends.some((y) => near(x.at, y.at, Math.max(a.width, b.width) / 2) && (x.layer === undefined || y.layer === undefined || x.layer === y.layer)),
        );
        if (meet) root.set(find(a.id), find(b.id));
      }
  // A run is kept when every pad it reaches is one of the parts', and it reaches one.
  const state = new Map<Id, { own: boolean; other: boolean }>();
  for (const p of pieces) {
    const s = state.get(find(p.id)) ?? { own: false, other: false };
    for (const e of p.ends)
      for (const pad of pads) {
        if (pad.net !== p.net || !onPad(pad, e.at, e.layer)) continue;
        if (mine.has(pad.part)) s.own = true;
        else s.other = true;
      }
    state.set(find(p.id), s);
  }
  return pieces.filter((p) => state.get(find(p.id))!.own && !state.get(find(p.id))!.other).map((p) => p.id);
}
