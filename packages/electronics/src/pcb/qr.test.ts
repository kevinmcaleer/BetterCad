import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { ElectronicsDesign } from "../model";
import { netlist } from "../nets";
import { boardPads } from "../board";
import { pictureRects } from "./picture";
import { QR_ID, QR_SQUARE, QUIET, addQr, qrInk, qrWidth } from "./qr";

const design = (name: string) => JSON.parse(readFileSync(join(__dirname, `../../../../fixtures/electronics/${name}.design.json`), "utf8")) as ElectronicsDesign;
const URL = "https://www.kevsrobots.com/projects/smars";

describe("a QR code on the silkscreen (#1084)", () => {
  it("inks the light squares and the quiet border, and leaves the dark squares bare", () => {
    const q = qrInk(URL)!;
    // 34 characters at level M is a version 3 code: 29 squares, and 4 of border each side.
    expect(q.cols).toBe(29 + 2 * QUIET);
    expect(q.rows).toBe(q.cols);
    const at = (x: number, y: number) => q.ink[y * q.cols + x];
    // The border is all ink.
    for (let i = 0; i < q.cols; i += 1)
      for (let k = 0; k < QUIET; k += 1) expect(at(i, k) && at(k, i) && at(i, q.cols - 1 - k) && at(q.cols - 1 - k, i)).toBe(true);
    // A finder mark in three corners: a dark ring, a light ring, a dark 3 by 3 middle. Dark is bare board.
    for (const [ox, oy] of [
      [QUIET, QUIET],
      [q.cols - QUIET - 7, QUIET],
      [QUIET, q.cols - QUIET - 7],
    ] as const) {
      expect(at(ox, oy)).toBe(false);
      expect(at(ox + 6, oy + 6)).toBe(false);
      expect(at(ox + 1, oy + 1)).toBe(true);
      expect(at(ox + 3, oy + 3)).toBe(false);
    }
    // The fourth corner has no finder mark.
    expect([0, 1, 2, 3, 4, 5, 6].every((k) => at(q.cols - QUIET - 1 - k, q.cols - QUIET - 1) === false)).toBe(false);
    expect(qrWidth(URL)).toBe(37 * QR_SQUARE);
  });

  it("says no to nothing and to a text too long for a small board", () => {
    expect(qrInk("  ")).toBeNull();
    expect(qrInk("x".repeat(101))).toBeNull();
    expect(qrInk("x".repeat(100))).not.toBeNull();
  });

  it("goes on the board clear of every pad and inside the edge, and a second one takes the first one's place", () => {
    const d = design("robot-hat");
    const out = addQr(d, URL);
    expect(out).toMatchObject({ ok: true, side: "top" });
    const pic = out.design.board!.pictures!.find((p) => p.id === QR_ID)!;
    expect(pic.w).toBeCloseTo(18.5);
    const box = { x1: pic.x, y1: pic.y, x2: pic.x + pic.w, y2: pic.y + pic.w };
    for (const p of boardPads(out.design, netlist(out.design)).filter((x) => x.pad.kind !== "smd" || x.side === "top"))
      expect(p.at[0] < box.x1 || p.at[0] > box.x2 || p.at[1] < box.y1 || p.at[1] > box.y2, `${p.ref} pad at ${p.at[0]}, ${p.at[1]}`).toBe(true);
    expect(pictureRects(pic).length).toBeGreaterThan(50);
    const again = addQr(out.design, "https://www.kevsrobots.com");
    expect(again.design.board!.pictures!.filter((p) => p.id === QR_ID)).toHaveLength(1);
    // No board, or nothing to say: nothing happens.
    expect(addQr({ ...d, board: undefined } as ElectronicsDesign, URL)).toMatchObject({ ok: false, why: "empty" });
    expect(addQr(d, "x".repeat(200))).toMatchObject({ ok: false, why: "long" });
    // A crowded top sends it underneath: the robot board from blocks has no clear room for it on top.
    expect(addQr(design("robot-blocks"), "https://www.kevsrobots.com")).toMatchObject({ ok: true, side: "bottom" });
  });
});
