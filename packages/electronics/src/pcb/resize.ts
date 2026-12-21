/**
 * A plain board resized by its edges and corners (#950). A plain board is a rectangle, with square or round corners,
 * that follows nothing in the model: its sides can be dragged. A board that follows a sketch or a face, or has a
 * shape of its own, is not plain, and the model or Board setup changes it.
 */
import { boardSize } from "../board";
import { q } from "../geom";
import type { Board, Corner, ElectronicsDesign, P2 } from "../model";
import { wholeBoard } from "./pour";
import { outlineRadius, roundedOutline } from "./route";

/** The smallest and largest side a board can be dragged to, mm: the same as Board setup's fields. */
export const BOARD_MIN = 2;
export const BOARD_MAX = 500;

/** A plain board's box and corner radius, mm. */
export interface BoardBox {
  x: number;
  y: number;
  w: number;
  h: number;
  r: number;
}

/** The sides a grip moves: the left or right one, the bottom or top one, or one of each for a corner. */
export interface BoardGrip {
  x?: "min" | "max";
  y?: "min" | "max";
}

/** The box of a plain board, or null where the board follows the model or has a shape of its own. */
export function plainBoard(board: Pick<Board, "outline" | "outlineFrom" | "standard">): BoardBox | null {
  // A board locked to a standard (#954) keeps the standard's outline.
  if (board.outlineFrom || (board.standard && !board.standard.unlocked)) return null;
  const o = board.outline;
  const { x, y, w, h } = boardSize(board);
  const r = outlineRadius(o);
  if (r > 0) return { x, y, w, h, r };
  if (o.length !== 4 || o.some((c) => c.bulge)) return null;
  const onBox = o.every((c) => (Math.abs(c.x - x) < 1e-6 || Math.abs(c.x - x - w) < 1e-6) && (Math.abs(c.y - y) < 1e-6 || Math.abs(c.y - y - h) < 1e-6));
  return onBox ? { x, y, w, h, r: 0 } : null;
}

/** The outline of a box: a rectangle with its corners rounded by `r`. */
export function boxOutline(box: BoardBox): Corner[] {
  return roundedOutline(box.w, box.h, box.r).map((c) => ({ ...c, x: q(c.x + box.x), y: q(c.y + box.y) }));
}

/** The grip of a plain board under a point: a corner first, then an edge. Null off the outline. */
export function boardGripAt(box: BoardBox, p: P2, tol: number): BoardGrip | null {
  const near = (v: number, at: number) => Math.abs(v - at) <= tol;
  const inX = p[0] >= box.x - tol && p[0] <= box.x + box.w + tol;
  const inY = p[1] >= box.y - tol && p[1] <= box.y + box.h + tol;
  const x = !inY ? undefined : near(p[0], box.x) ? "min" : near(p[0], box.x + box.w) ? "max" : undefined;
  const y = !inX ? undefined : near(p[1], box.y) ? "min" : near(p[1], box.y + box.h) ? "max" : undefined;
  if (!x && !y) return null;
  return { ...(x ? { x } : {}), ...(y ? { y } : {}) };
}

/** A box with the grip's sides moved to a point. The opposite sides stay, and no side goes under or over the limits. */
export function boxResized(box: BoardBox, grip: BoardGrip, to: P2): BoardBox {
  const side = (at: number, len: number, which: "min" | "max" | undefined, v: number): [number, number] => {
    if (!which) return [at, len];
    const size = Math.min(BOARD_MAX, Math.max(BOARD_MIN, which === "max" ? v - at : at + len - v));
    return which === "max" ? [at, q(size)] : [q(at + len - size), q(size)];
  };
  const [x, w] = side(box.x, box.w, grip.x, to[0]);
  const [y, h] = side(box.y, box.h, grip.y, to[1]);
  return { x, y, w, h, r: box.r };
}

const same = (a: P2[], b: P2[]) => a.length === b.length && a.every((p, i) => Math.abs(p[0] - b[i]![0]) < 1e-3 && Math.abs(p[1] - b[i]![1]) < 1e-3);

/**
 * Gives a plain board a new box. Parts, tracks and holes stay where they are; a pour that covered the whole board
 * covers the whole of the new one. Nothing changes on a board that is not plain.
 */
export function setBoardBox(d: ElectronicsDesign, box: BoardBox): ElectronicsDesign {
  const b = d.board;
  if (!b || !plainBoard(b)) return d;
  const outline = boxOutline(box);
  const was = wholeBoard(b);
  const now = wholeBoard({ outline });
  const pours = b.pours.some((p) => same(p.outline, was)) ? b.pours.map((p) => (same(p.outline, was) ? { ...p, outline: now } : p)) : b.pours;
  return { ...d, board: { ...b, outline, pours } };
}

/** A plain board with a grip dragged to a point, worked out from the board as it was picked up. */
export function resizeBoard(d: ElectronicsDesign, grip: BoardGrip, to: P2): ElectronicsDesign {
  const box = d.board && plainBoard(d.board);
  return box ? setBoardBox(d, boxResized(box, grip, to)) : d;
}

/** The pointer for a grip: the arrows that show which way it drags. Y runs up on the board and down on the screen. */
export function gripCursor(grip: BoardGrip): string {
  if (grip.x && grip.y) return grip.x === grip.y ? "nesw-resize" : "nwse-resize";
  return grip.x ? "ew-resize" : "ns-resize";
}
