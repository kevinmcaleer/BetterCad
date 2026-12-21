import { addLabel, placePart, freeSpotOnSheet } from "../edit";
import { placedPins } from "../nets";
import { q } from "../geom";
import {
  emptyBoard,
  type Board,
  type BoardHole,
  type ComponentDef,
  type Corner,
  type ElectronicsDesign,
  type Id,
  type Keepout,
  type P2,
  type Placement,
} from "../model";
import { PI_HAT } from "./piHat";
import type { BoardStandard, StandardPin } from "./types";
import { UNO_SHIELD } from "./uno";

export type { BoardStandard, KeepClear, PinJob, Sourced, StandardOption, StandardPin, StandardRail } from "./types";
export { PI_HAT, UNO_SHIELD };

/** The standards a board can be built to (#954), in the order they are offered. */
export const STANDARDS: BoardStandard[] = [UNO_SHIELD, PI_HAT];

export const standardById = (id: string | undefined): BoardStandard | undefined => STANDARDS.find((s) => s.id === id);

/** The standard a board is built to, if this build knows it. */
export const standardOf = (board: Pick<Board, "standard"> | undefined): BoardStandard | undefined => standardById(board?.standard?.id);

/** True while the standard holds the board's outline, host connector and holes in place. */
export const standardLocked = (board: Pick<Board, "standard"> | undefined): boolean => !!board?.standard && !board.standard.unlocked && !!standardOf(board);

/** The standard's outline and cut-outs with the chosen options on. A later option's shape wins. */
export function standardShape(std: BoardStandard, options: string[] = []): { outline: Corner[]; cutouts: Corner[][] } {
  let outline = std.outline;
  let cutouts = std.cutouts ?? [];
  for (const o of std.options) {
    if (!options.includes(o.id)) continue;
    if (o.outline) outline = o.outline;
    if (o.cutouts) cutouts = [...cutouts, ...o.cutouts];
  }
  return { outline: outline.map((c) => ({ ...c })), cutouts: cutouts.map((c) => c.map((p) => ({ ...p }))) };
}

/** A hole or keep-out the standard put on the board: its id starts with this, so a later change can find it. */
const OWN = "std-";

/** A circle as a keep-out's outline: sixteen sides, just outside the circle. */
function ring(x: number, y: number, d: number): P2[] {
  const r = d / 2 / Math.cos(Math.PI / 16);
  return Array.from({ length: 16 }, (_, i): P2 => [q(x + r * Math.cos((i * Math.PI) / 8)), q(y + r * Math.sin((i * Math.PI) / 8))]);
}

function standardHoles(std: BoardStandard): BoardHole[] {
  return std.holes.map((h, i) => ({ id: `${OWN}hole${i + 1}`, x: h.x, y: h.y, drill: h.drill, locked: true }));
}

/** The bare board the maker asks for round each hole: no tracks and no pour there. */
function standardKeepouts(std: BoardStandard): Keepout[] {
  return [
    ...std.holes.flatMap((h, i): Keepout[] => (h.land ? [{ id: `${OWN}land${i + 1}`, outline: ring(h.x, h.y, h.land), tracks: true, pours: true }] : [])),
    // Where the host's tall parts sit under the board: no parts there, so Push to PCB and the board check keep off.
    ...std.keepClear.map((k): Keepout => ({ id: `${OWN}clear-${k.id}`, outline: k.outline.map((p): P2 => [p[0], p[1]]), parts: true })),
  ];
}

/** The host as the board carries it: its record, and where the middle of its underside sits below the board. */
function hostUnder(u: NonNullable<BoardStandard["under"]>): NonNullable<NonNullable<Board["standard"]>["under"]> {
  const shapes = u.body.model as { size: [number, number, number]; at: [number, number, number] }[];
  const span = (i: 0 | 1) => q(Math.max(...shapes.map((s) => s.at[i] + s.size[i] / 2)) - Math.min(...shapes.map((s) => s.at[i] - s.size[i] / 2)));
  const tall = q(Math.max(...shapes.map((s) => s.at[2] + s.size[2])));
  return { part: u.body, at: [u.at[0], u.at[1], -(u.gap + u.thickness)], size: [span(0), span(1), tall] };
}

export interface AppliedStandard {
  design: ElectronicsDesign;
  /** What changed, in words for the card. */
  said: string[];
}

/**
 * Builds the board to a standard (#954, #957): its outline and cut-outs, its mounting holes, and the host connector
 * on the schematic and locked in place on the board. Using it again, with other options or another standard, moves
 * what the last one placed and keeps everything else. `lookup` gives a part of the library by its id.
 */
export function applyStandard(
  d: ElectronicsDesign,
  std: BoardStandard,
  lookup: (id: string) => ComponentDef | undefined,
  options: string[] = [],
): AppliedStandard | null {
  const def = lookup(std.connector.part);
  const pkg = def?.packages[std.connector.pkg];
  if (!def || !pkg) return null;
  const said: string[] = [];
  const was = d.board?.standard;
  const on = options.filter((o) => std.options.some((x) => x.id === o));
  let next = d;
  let host = was?.id === std.id ? was.host : undefined;
  // Another standard's connector goes, with its symbol and whatever was wired to it left as labels on open wires.
  if (was?.host && was.id !== std.id) {
    const gone = d.parts.find((p) => p.id === was.host);
    next = dropPart(next, was.host);
    if (gone) said.push(`Took ${gone.value} off the board.`);
  }
  if (!host || !next.parts.some((p) => p.id === host)) {
    const sheet = next.sheets[0]!;
    const placed = placePart(next, sheet.id, def, freeSpotOnSheet(next, sheet, def), { value: std.connector.value, pkg: std.connector.pkg });
    next = placed.design;
    host = placed.part.id;
    // Its ground pins join the blocks' ground by name, as a block's own do.
    for (const pin of placedPins(next)) if (pin.part === host && pin.name === "GND") next = addLabel(next, sheet.id, "GND", pin.at[0], pin.at[1]);
    said.push(`Added ${std.connector.value}, with every pin named.`);
  }
  const board = next.board ?? emptyBoard();
  const hostPart = next.parts.find((p) => p.id === host)!;
  const placement: Placement = {
    ...(board.placements.find((p) => p.part === host) ?? { part: host }),
    x: std.connector.x,
    y: std.connector.y,
    rot: std.connector.rot,
    side: std.connector.side,
    locked: true,
    ref: hostPart.ref,
    footprint: pkg.footprint.name,
  };
  const shape = standardShape(std, on);
  const rest = { ...board };
  delete rest.outlineFrom;
  delete rest.cutouts;
  const made: Board = {
    ...rest,
    outline: shape.outline,
    ...(shape.cutouts.length ? { cutouts: shape.cutouts } : {}),
    standard: { id: std.id, ...(on.length ? { options: on } : {}), host, ...(std.under ? { under: hostUnder(std.under) } : {}) },
    placements: [...board.placements.filter((p) => p.part !== host), placement],
    holes: [...board.holes.filter((h) => !h.id.startsWith(OWN)), ...standardHoles(std)],
    keepouts: [...board.keepouts.filter((k) => !k.id.startsWith(OWN)), ...standardKeepouts(std)],
  };
  said.push(`The board is ${std.article} ${std.name} now: its outline, connector and holes are locked to the standard.`);
  return { design: { ...next, board: made }, said };
}

/** Takes a part out of the design: its symbols, and its footprint on the board. */
function dropPart(d: ElectronicsDesign, id: Id): ElectronicsDesign {
  return {
    ...d,
    parts: d.parts.filter((p) => p.id !== id),
    sheets: d.sheets.map((s) => ({ ...s, symbols: s.symbols.filter((y) => y.part !== id) })),
    ...(d.board ? { board: { ...d.board, placements: d.board.placements.filter((p) => p.part !== id) } } : {}),
  };
}

/**
 * Lets go of the standard's locks (#957): the outline can be resized and the connector and holes moved. The board
 * still says which standard it was built to, so the check can say what no longer matches.
 */
export function unlockStandard(d: ElectronicsDesign, unlocked = true): ElectronicsDesign {
  const b = d.board;
  if (!b?.standard) return d;
  const use = { ...b.standard };
  delete use.unlocked;
  return {
    ...d,
    board: {
      ...b,
      standard: unlocked ? { ...use, unlocked: true } : use,
      placements: b.placements.map((p) => {
        if (p.part !== use.host) return p;
        const open = { ...p };
        delete open.locked;
        return unlocked ? open : { ...open, locked: true };
      }),
      holes: b.holes.map((h) => {
        if (!h.id.startsWith(OWN)) return h;
        const open = { ...h };
        delete open.locked;
        return unlocked ? open : { ...open, locked: true };
      }),
    },
  };
}

/**
 * Makes the board a plain one again: the standard is forgotten and nothing is locked. The outline, the connector
 * and the holes stay as they are, as the board's own.
 */
export function leaveStandard(d: ElectronicsDesign): ElectronicsDesign {
  const open = unlockStandard(d);
  if (!open.board?.standard) return d;
  const board = { ...open.board };
  delete board.standard;
  return { ...open, board: { ...board, holes: board.holes.map((h, i) => (h.id.startsWith(OWN) ? { ...h, id: `h-${h.id.slice(OWN.length)}-${i}` } : h)) } };
}

/** The host's pin table by pin number. */
export const pinsByNumber = (std: BoardStandard): Map<string, StandardPin> => new Map(std.pins.map((p) => [p.pin, p]));

/** True for a hole or keep-out the standard placed. */
export const isStandardOwn = (id: Id): boolean => id.startsWith(OWN);
