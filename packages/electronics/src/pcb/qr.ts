import qrcode from "qrcode-generator";
import type { ElectronicsDesign } from "../model";
import { addPicture, packInk } from "./picture";
import { freeSpot } from "./silk";

/**
 * A QR CODE ON THE SILKSCREEN (#1084)
 * =============================================================================
 *
 * A link to the project's page, printed on the board. Silkscreen ink is the light colour on most boards (white on
 * green, blue, red or black), and a reader wants dark squares on a light ground. So the ink is the code's light
 * squares and the quiet border round them, and the dark squares are left as bare board.
 *
 * The squares are made by qrcode-generator (MIT). Error correction is level M: a scratch or a via through the code
 * still reads.
 */
export const QR_ID = "sk-qr";
/** The quiet border a reader needs, in squares. */
export const QUIET = 4;
/** The smallest square that prints and reads back off a board, mm: well over both houses' 0.15 mm line. */
export const QR_SQUARE = 0.5;
/** The longest text that still makes a code small enough for a robot's board (version 6, 41 squares). */
export const QR_MAX = 100;

/** The code for a text as ink cells with its border: true is ink, which is a light square. Null when it is too long. */
export function qrInk(text: string): { cols: number; rows: number; ink: boolean[] } | null {
  const t = text.trim();
  if (!t || t.length > QR_MAX) return null;
  const qr = qrcode(0, "M");
  qr.addData(t, "Byte");
  qr.make();
  const n = qr.getModuleCount();
  const cols = n + 2 * QUIET;
  const ink: boolean[] = [];
  for (let y = 0; y < cols; y += 1)
    for (let x = 0; x < cols; x += 1) {
      const inCode = x >= QUIET && y >= QUIET && x < QUIET + n && y < QUIET + n;
      ink.push(!(inCode && qr.isDark(y - QUIET, x - QUIET)));
    }
  return { cols, rows: cols, ink };
}

/** How wide the code for a text prints, mm, at a square size. */
export const qrWidth = (text: string, square = QR_SQUARE): number | null => {
  const q = qrInk(text);
  return q ? q.cols * square : null;
};

export type QrResult =
  { design: ElectronicsDesign; ok: true; w: number; side: "top" | "bottom" } | { design: ElectronicsDesign; ok: false; why: "empty" | "long" | "room" };

/** Puts the code for a text on the silkscreen in a clear place, on top or else underneath, in place of the one before. */
export function addQr(d: ElectronicsDesign, text: string, square = QR_SQUARE): QrResult {
  if (!d.board || !text.trim()) return { design: d, ok: false, why: "empty" };
  const q = qrInk(text);
  if (!q) return { design: d, ok: false, why: "long" };
  const base: ElectronicsDesign = { ...d, board: { ...d.board, pictures: (d.board.pictures ?? []).filter((p) => p.id !== QR_ID) } };
  const w = q.cols * square;
  for (const side of ["top", "bottom"] as const) {
    const at = freeSpot(base, w, w, side);
    if (at) {
      const pic = { layer: `silk-${side}` as const, x: at.x, y: at.y, w, cols: q.cols, rows: q.rows, bits: packInk(q.ink, q.cols, q.rows) };
      return { design: addPicture(base, pic, QR_ID), ok: true, w, side };
    }
  }
  return { design: d, ok: false, why: "room" };
}
