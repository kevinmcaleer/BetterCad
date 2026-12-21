import { boardPads } from "../board";
import type { ElectronicsDesign, P2 } from "../model";
import { netlist, type Netlist } from "../nets";
import { applyRoutes, autoroute, type AutorouteOptions, type AutorouteResult, type Route } from "./autoroute";
import { fanOut } from "./fanout";
import { addPour, wholeBoard } from "./pour";
import { addStitching } from "./stitch";
import { classForAmps, widenForAmps } from "./robot";

/** The board's ground: the net named for it with the most pins on it. None: the design has no ground by name. */
export function groundNet(nl: Netlist): string | undefined {
  const named = nl.nets.filter((n) => /^(GND|GROUND|VSS|0V)$/i.test(n.name.replace(/^.*[./]/, "")));
  return named.sort((a, b) => b.pins.length - a.pins.length)[0]?.name;
}

export interface LayoutResult extends AutorouteResult {
  /** The ground net it poured. None: the design has no ground by name, and it only routed. */
  ground?: string;
  /** How many pours it added: none where the board already had ground on that side. */
  poured: number;
  /** Vias added to join the two pours. */
  stitched: number;
}

/** How many times it starts again with the nets that found no way put first. */
const TRIES = 4;

/**
 * Lays out a simple board in one go (#934): pours ground over the whole board on both sides where it has no ground
 * pour yet, routes everything, and joins the two pours with vias. It only adds copper: what is on the board stays.
 * A connection with no way through is usually one that came too late, so it starts again with those nets first, a
 * few times, and keeps the best go.
 */
export function layOut(d: ElectronicsDesign, opts: AutorouteOptions = {}): LayoutResult {
  if (!d.board) return { design: d, routes: [], routed: 0, failed: [], total: 0, poured: 0, stitched: 0 };
  const nl = netlist(d);
  const ground = opts.nets ? undefined : groundNet(nl);
  if (!ground) return { ...autoroute(d, opts), poured: 0, stitched: 0 };
  // Nets that carry a motor's or a supply's current route at the width it needs (#945).
  let design = opts.nets ? d : classForAmps(d, nl);
  let poured = 0;
  for (const layer of ["top", "bottom"] as const)
    if (!design.board!.pours.some((p) => p.net === ground && p.layer === layer)) {
      design = addPour(design, ground, layer, wholeBoard(design.board!));
      poured += 1;
    }
  let best: AutorouteResult | undefined;
  const early: string[] = [];
  // Ground pads a go left cut off from the pours: the next go gives them a via first.
  const shut: P2[] = [];
  for (let go = 0; go < TRIES; go += 1) {
    const got = oneGo(design, nl, ground, early, shut, opts);
    if (!best || got.failed.length < best.failed.length) best = got;
    if (!got.failed.length) break;
    const more = [...new Set(got.failed.map((f) => f.net))].filter((n) => n !== ground && !early.includes(n));
    const cut = got.failed
      .filter((f) => f.net === ground)
      .flatMap((f) => [f.a, f.b])
      .filter((e) => !shut.some((x) => x[0] === e[0] && x[1] === e[1]));
    if (!more.length && !cut.length) break;
    early.unshift(...more);
    shut.push(...cut);
  }
  // A wide track cannot always reach a fine-pitch pin (a 1 mm track to a motor driver's 0.4 mm lead). Nets it found no
  // way for, that were put in the Power class only for their current, go once more at the board's own width; they are
  // widened below where there is room, and the board check says where they are still thin (#961).
  const before = new Set((d.board.classes ?? []).flatMap((c) => c.nets));
  const stuck = [...new Set(best!.failed.map((f) => f.net))].filter(
    (n) => n !== ground && !before.has(n) && design.board!.classes.some((c) => c.nets.includes(n)),
  );
  if (stuck.length) {
    const narrow = {
      ...design,
      board: { ...design.board!, classes: design.board!.classes.map((c) => ({ ...c, nets: c.nets.filter((n) => !stuck.includes(n)) })) },
    };
    const got = oneGo(narrow, nl, ground, [...stuck, ...early], shut, opts);
    if (got.failed.length < best!.failed.length) best = got;
  }
  let out = best!;
  // Tracks that carry a motor's or a supply's current are widened to what it needs, where they have the room (#945),
  // before the stitching vias take that room.
  const wide = widenForAmps(out.design, nl);
  if (wide.widened) out = { ...out, design: wide.design };
  // Vias every few millimetres join the two pours, so a piece a track has cut off on one side is joined on the other.
  let stitched = 0;
  const top = out.design.board!.pours.find((p) => p.net === ground && p.layer === "top");
  if (top) {
    const done = addStitching(out.design, top.id);
    stitched = done.added;
    if (done.added) out = { ...out, design: done.design };
  }
  // A widened track can cut the thread of pour that joined a ground pad. Whatever that leaves gets a track of its own.
  if (wide.widened && !out.failed.length) {
    const mop = autoroute(out.design, { ...opts, ripUp: false, onProgress: () => {} });
    if (mop.total) out = { ...out, design: mop.design, routes: [...out.routes, ...mop.routes], routed: out.routed + mop.routed, failed: mop.failed };
  }
  return { ...out, total: out.routed + out.failed.length, ground, poured, stitched };
}

function oneGo(design: ElectronicsDesign, nl: Netlist, ground: string, early: string[], shut: P2[], opts: AutorouteOptions): AutorouteResult {
  const routes: Route[] = [];
  // A chip's ground pin between two other pins joins the pour by a thread of copper that the next track or via cuts.
  // Each gets a short track and a via to the pour on the other side first, while there is room for one.
  const pads = boardPads(design, nl);
  const tight = pads.filter(
    (p) =>
      p.net === ground &&
      p.pad.kind === "smd" &&
      (shut.some((x) => Math.hypot(x[0] - p.at[0], x[1] - p.at[1]) < 1e-6) ||
        pads.filter((o) => o.part === p.part && o !== p && o.net !== ground && Math.hypot(o.at[0] - p.at[0], o.at[1] - p.at[1]) < 1).length >= 2),
  );
  if (tight.length) {
    // Fan-out only looks at pads with a connection to make, so it is asked with the pours out of the way.
    const bare = { ...design, board: { ...design.board!, pours: [] } };
    const fanned = fanOut(
      bare,
      [...new Set(tight.map((p) => p.part))],
      tight.map((p) => p.at),
    );
    design = applyRoutes(design, fanned.routes);
    routes.push(...fanned.routes);
  }
  let routed = 0;
  if (early.length) {
    const head = autoroute(design, { ...opts, nets: early, ripUp: false, onProgress: () => {} });
    design = head.design;
    routes.push(...head.routes);
    routed = head.routed;
  }
  // One run for every net, so a ground pad a track cuts off from the pours can have that track taken up for it.
  const all = autoroute(design, opts);
  return { design: all.design, routes: [...routes, ...all.routes], routed: routed + all.routed, failed: all.failed, total: 0 };
}
