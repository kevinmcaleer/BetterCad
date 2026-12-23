import { describe, expect, it } from "vitest";
import { arrange, type Piece } from "./arrange";
import { robotBlocksBoard } from "./sampleBlocks";
import { robotHat } from "./sampleStandards";
import { lookup } from "./blocks.test";
import { boardPads } from "./board";
import { placePart } from "./edit";
import { turn } from "./geom";
import { isSocket, packageOf } from "./model";
import { EDGE_REACH } from "./pcb/robot";
import { applyChanges, boardChanges, footprintBox, mouthOf, outlineBox, turnedBox } from "./sync";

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

  it("turns the robot board's side-entry sockets to face the edge they are near", () => {
    const d = robotBlocksBoard();
    const edge = outlineBox(d.board!);
    let turned = 0;
    for (const part of d.parts.filter((p) => isSocket(d.defs[p.def]?.name))) {
      const f = packageOf(d, part)!.footprint;
      const mouth = mouthOf(f);
      if (!mouth) continue;
      const at = d.board!.placements.find((p) => p.part === part.id)!;
      const b = turnedBox(footprintBox(f), at.rot);
      const cx = at.x + (b.x1 + b.x2) / 2;
      const cy = at.y + (b.y1 + b.y2) / 2;
      const [mx, my] = turn(mouth, at.rot);
      // How far the board runs on in front of the opening.
      const ahead = mx ? (mx > 0 ? edge.x2 - cx : cx - edge.x1) : my > 0 ? edge.y2 - cy : cy - edge.y1;
      const nearest = Math.min(cx - edge.x1, edge.x2 - cx, cy - edge.y1, edge.y2 - cy);
      expect(Math.abs(ahead - nearest), `${part.ref} faces its edge`).toBeLessThan(0.01);
      // Its body ends within a millimetre of that edge.
      const depth = mx ? (b.x2 - b.x1) / 2 : (b.y2 - b.y1) / 2;
      expect(ahead - depth, `${part.ref} is at the edge`).toBeLessThan(1.01);
      turned++;
    }
    expect(turned).toBeGreaterThan(1);
  });

  it("keeps a socket that a part stops short of the edge clear of that part, so tracks still pass", () => {
    // The Robot HAT's Qwiic socket slides toward the top edge until the Pi header's pads are in its way.
    const d = robotHat(false).design;
    const part = d.parts.find((p) => /Qwiic/.test(d.defs[p.def]?.name ?? ""))!;
    const at = d.board!.placements.find((p) => p.part === part.id)!;
    const f = packageOf(d, part)!.footprint;
    const own = turnedBox(footprintBox(f), at.rot);
    const box = { x1: at.x + own.x1, y1: at.y + own.y1, x2: at.x + own.x2, y2: at.y + own.y2 };
    const [mx, my] = turn(mouthOf(f)!, at.rot);
    const pads = boardPads(d)
      .filter((p) => p.part !== part.id)
      .map((p) => ({ x: p.at[0], y: p.at[1] }));
    // Of the other pads in front of its opening, the nearest is at least 1.5 mm off.
    const ahead = pads
      .filter((p) => (mx ? p.y > box.y1 && p.y < box.y2 : p.x > box.x1 && p.x < box.x2))
      .map((p) => (mx > 0 ? p.x - box.x2 : mx < 0 ? box.x1 - p.x : my > 0 ? p.y - box.y2 : box.y1 - p.y))
      .filter((g) => g > 0);
    expect(ahead.length).toBeGreaterThan(0);
    expect(Math.min(...ahead)).toBeGreaterThanOrEqual(1.5);
  });

  it("leaves a socket a cable enters from above as it is", () => {
    const d = robotBlocksBoard();
    const upright = d.parts.flatMap((p) => {
      const f = packageOf(d, p)?.footprint;
      return f && isSocket(d.defs[p.def]?.name) && !mouthOf(f) ? [d.board!.placements.find((at) => at.part === p.id)!] : [];
    });
    for (const at of upright) expect(at.rot % 360).toBe(0);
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
