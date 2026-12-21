import { describe, expect, it } from "vitest";
import { arrange, type Piece } from "./arrange";
import { robotBlocksBoard } from "./sampleBlocks";
import { lookup } from "./blocks.test";
import { boardPads } from "./board";
import { placePart } from "./edit";
import { isSocket } from "./model";
import { EDGE_REACH } from "./pcb/robot";
import { applyChanges, boardChanges, outlineBox } from "./sync";

const piece = (w: number, h: number, ties: [number, number][] = []): Piece => ({ w, h, ties: new Map(ties) });
const overlap = (a: { x1: number; y1: number; x2: number; y2: number }, b: typeof a) =>
  a.x1 < b.x2 - 1e-6 && b.x1 < a.x2 - 1e-6 && a.y1 < b.y2 - 1e-6 && b.y1 < a.y2 - 1e-6;

describe("setting clusters out (#933)", () => {
  it("keeps pieces apart by the gap and puts tied ones side by side", () => {
    // 0 is tied to 3, and 1 to 2; nothing else.
    const boxes = arrange([piece(10, 10, [[3, 2]]), piece(6, 4, [[2, 1]]), piece(6, 4, [[1, 1]]), piece(8, 8, [[0, 2]])], 2);
    for (let i = 0; i < boxes.length; i += 1)
      for (let j = i + 1; j < boxes.length; j += 1) {
        const a = boxes[i]!;
        expect(overlap({ x1: a.x1 - 2 + 1e-3, y1: a.y1 - 2 + 1e-3, x2: a.x2 + 2 - 1e-3, y2: a.y2 + 2 - 1e-3 }, boxes[j]!), `${i} ${j}`).toBe(false);
      }
    // Tied pieces are neighbours: nothing but the gap between them.
    const apart = (i: number, j: number) => {
      const [a, b] = [boxes[i]!, boxes[j]!];
      return Math.max(a.x1 - b.x2, b.x1 - a.x2, a.y1 - b.y2, b.y1 - a.y2);
    };
    expect(apart(0, 3)).toBeCloseTo(2);
    expect(apart(1, 2)).toBeCloseTo(2);
  });

  it("puts a socket's piece on the outside of the lot", () => {
    // The socket is tied to everything, which would otherwise pull it into the middle.
    const others = Array.from({ length: 8 }, (_, i) =>
      piece(10, 10, [
        [8, 3],
        [(i + 1) % 8, 1],
      ]),
    );
    const socket: Piece = {
      ...piece(
        8,
        6,
        others.map((_, i): [number, number] => [i, 3]),
      ),
      edge: true,
    };
    const boxes = arrange([...others, socket], 2);
    const all = boxes.reduce((a, b) => ({ x1: Math.min(a.x1, b.x1), y1: Math.min(a.y1, b.y1), x2: Math.max(a.x2, b.x2), y2: Math.max(a.y2, b.y2) }));
    const s = boxes[8]!;
    expect(Math.min(s.x1 - all.x1, all.x2 - s.x2, s.y1 - all.y1, all.y2 - s.y2)).toBeCloseTo(0);
  });

  it("leaves the robot board's sockets where a cable reaches them", () => {
    const d = robotBlocksBoard();
    const edge = outlineBox(d.board!);
    const sockets = d.parts.filter((p) => isSocket(d.defs[p.def]?.name));
    expect(sockets.length).toBeGreaterThan(1);
    for (const part of sockets) {
      const pads = boardPads(d).filter((p) => p.part === part.id);
      const far = Math.min(...pads.map((p) => Math.min(p.at[0] - edge.x1, edge.x2 - p.at[0], p.at[1] - edge.y1, edge.y2 - p.at[1])));
      expect(far, part.ref).toBeLessThan(EDGE_REACH);
    }
  });

  it("puts every part of the robot board on a board grown to hold them", () => {
    const d = robotBlocksBoard();
    const edge = outlineBox(d.board!);
    expect(edge.x2 - edge.x1).toBeGreaterThan(50);
    expect(edge.x2 - edge.x1).toBeLessThan(90);
    expect(edge.y2 - edge.y1).toBeLessThan(80);
    for (const p of boardPads(d)) expect(p.at[0] > 1 && p.at[0] < edge.x2 - 1 && p.at[1] > 1 && p.at[1] < edge.y2 - 1, `${p.ref}.${p.pad.number}`).toBe(true);
  });

  it("finds room on a board that is already there, and parks what has none beside it", () => {
    const d = robotBlocksBoard();
    const edge = outlineBox(d.board!);
    // One resistor fits in a gap; a second Pico does not.
    const small = placePart(d, d.sheets[0]!.id, lookup("resistor")!, { x: 500, y: 500 });
    const one = applyChanges(small.design, boardChanges(small.design));
    const r = one.board!.placements.find((p) => p.part === small.part.id)!;
    expect(r.x > edge.x1 && r.x < edge.x2 && r.y > edge.y1 && r.y < edge.y2).toBe(true);
    expect(outlineBox(one.board!)).toEqual(edge);
    const big = placePart(d, d.sheets[0]!.id, lookup("pico")!, { x: 500, y: 500 });
    const two = applyChanges(big.design, boardChanges(big.design));
    expect(two.board!.placements.find((p) => p.part === big.part.id)!.x).toBeGreaterThan(edge.x2);
  });
});
