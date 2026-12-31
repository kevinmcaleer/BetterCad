import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { boardPads } from "../board";
import { moveOnBoard } from "../edit";
import { placeBlock } from "../blocks";
import { emptyDesign } from "../model";
import { netlist } from "../nets";
import { blockFileText, blockFromGroup, buildOwn, pointChoices, readBlockFile } from "../ownBlocks";
import { pushToBoard } from "../sync";
import { checkBoard } from "./drc";
import type { ElectronicsDesign, Id, P2 } from "../model";
import { insideCopper } from "./inside";

/** The motor shield sample (#964): made from blocks, laid out and routed. */
const shield = (): ElectronicsDesign =>
  JSON.parse(readFileSync(join(__dirname, "../../../../fixtures/electronics/motor-shield.design.json"), "utf8")) as ElectronicsDesign;
/** The parts of each piece on the sheet. */
const pieces = (d: ElectronicsDesign) =>
  d.sheets.flatMap((s) =>
    (s.groups ?? []).filter((g) => g.block).map((g) => ({ name: g.name, parts: s.symbols.filter((y) => g.members.includes(y.id)).map((y) => y.part) })),
  );
const ends = (d: ElectronicsDesign, id: Id): P2[] => {
  const t = d.board!.tracks.find((x) => x.id === id);
  if (t) return [t.pts[0]!, t.pts.at(-1)!];
  const v = d.board!.vias.find((x) => x.id === id)!;
  return [[v.x, v.y]];
};

describe("the copper that belongs to a piece (#1087)", () => {
  it("is the tracks between a piece's own pads, and none that reach another part", () => {
    const d = shield();
    const pads = boardPads(d);
    let found = 0;
    for (const piece of pieces(d)) {
      const mine = new Set(piece.parts);
      const ids = insideCopper(d, piece.parts);
      found += ids.length;
      for (const id of ids)
        for (const e of ends(d, id)) {
          // No end of an inside track sits on a pad of a part outside the piece.
          const on = pads.filter((p) => Math.hypot((p.centre ?? p.at)[0] - e[0], (p.centre ?? p.at)[1] - e[1]) <= Math.max(p.pad.w, p.pad.h) / 2);
          for (const p of on) expect(mine.has(p.part), `${piece.name} ${id} on ${p.ref}`).toBe(true);
        }
    }
    expect(found).toBeGreaterThan(5);
    // Every part at once: all the board's joined copper is inside.
    const all = insideCopper(
      d,
      d.parts.map((p) => p.id),
    );
    expect(all.length).toBeGreaterThan(found);
    expect(insideCopper(d, [])).toEqual([]);
  });

  it("moves with the piece, and the rest of the board stays put", () => {
    const d = shield();
    const piece = pieces(d)
      .map((p) => ({ ...p, ids: insideCopper(d, p.parts) }))
      .sort((a, b) => b.ids.length - a.ids.length)[0]!;
    expect(piece.ids.length).toBeGreaterThan(2);
    const moved = moveOnBoard(d, piece.parts, 3, -2);
    const inside = new Set(piece.ids);
    for (const t of d.board!.tracks) {
      const now = moved.board!.tracks.find((x) => x.id === t.id)!;
      const by = [now.pts[0]![0] - t.pts[0]![0], now.pts[0]![1] - t.pts[0]![1]].map((v) => Math.round(v * 1000) / 1000);
      expect(by, t.id).toEqual(inside.has(t.id) ? [3, -2] : [0, 0]);
    }
    for (const v of d.board!.vias) {
      const now = moved.board!.vias.find((x) => x.id === v.id)!;
      expect(Math.round((now.x - v.x) * 1000) / 1000, v.id).toBe(inside.has(v.id) ? 3 : 0);
    }
    // The same tracks are still the piece's own after the move: they still end on its pads.
    expect(new Set(insideCopper(moved, piece.parts))).toEqual(inside);
    // A part locked in place takes nothing with it.
    const locked = { ...d, board: { ...d.board!, placements: d.board!.placements.map((p) => (piece.parts.includes(p.part) ? { ...p, locked: true } : p)) } };
    expect(moveOnBoard(locked, piece.parts, 3, -2).board!.tracks).toEqual(locked.board!.tracks);
  });

  it("is kept by a piece you save, and set down with it on the next board", () => {
    const d = shield();
    const sheet = d.sheets[0]!;
    const groups = (sheet.groups ?? []).filter((g) => g.block);
    const withCopper = pieces(d)
      .map((p, i) => ({ ...p, g: groups[i]!, ids: insideCopper(d, p.parts) }))
      .sort((a, b) => b.ids.length - a.ids.length)[0]!;
    const own = blockFromGroup(d, sheet.id, withCopper.g.id, { name: "My routed piece", summary: "", points: pointChoices(d, sheet.id, withCopper.g.id) })!;
    // Every part has its place, and the copper is the piece's inside tracks, each named by one of its pins.
    expect(Object.keys(own.spec.layout!).sort()).toEqual(own.spec.parts.map((p) => p.ref).sort());
    const copper = own.spec.copper!;
    expect(copper.tracks.length + copper.vias.length).toBe(withCopper.ids.length);
    const refs = new Set(own.spec.parts.map((p) => p.ref));
    for (const t of [...copper.tracks, ...copper.vias]) expect(refs.has(t.pin.split(":")[0]!), t.pin).toBe(true);

    // It goes to a file and back with its copper, lands on an empty board whole, and its tracks are on the right nets.
    const read = readBlockFile(blockFileText(own));
    if (typeof read === "string") throw new Error(read);
    expect(read.spec.copper).toEqual(copper);
    const placed = placeBlock(emptyDesign(), "sh1", buildOwn(read), [0, 0]).design;
    expect(placed.sheets[0]!.groups![0]!.block!.copper!.tracks.length).toBe(copper.tracks.length);
    const pushed = pushToBoard(placed).design;
    const board = pushed.board!;
    expect(board.tracks.length).toBe(copper.tracks.length);
    expect(board.vias.length).toBe(copper.vias.length);
    const nets = new Set(netlist(pushed).nets.map((n) => n.name));
    for (const t of board.tracks) expect(nets.has(t.net), t.net).toBe(true);
    // Every landed track still runs between the piece's own pads.
    expect(
      insideCopper(
        pushed,
        pushed.parts.map((x) => x.id),
      ).length,
    ).toBe(board.tracks.length + board.vias.length);
    // The parts sit as they did, one to another.
    const at = (b: typeof board, ref: string) => b.placements.find((x) => x.ref === ref)!;
    const [a, c] = [own.spec.parts[0]!.ref, own.spec.parts.at(-1)!.ref];
    expect(at(board, c).x - at(board, a).x).toBeCloseTo(at(d.board!, c).x - at(d.board!, a).x, 2);
    expect(at(board, c).rot).toBe(at(d.board!, c).rot);
    // Under the rules it was routed to, nothing it carried shorts or crowds anything. A new board's own rules still
    // check it: copper routed to PCBWay's gaps is flagged on a board with wider ones.
    const same = { ...pushed, board: { ...board, rules: d.board!.rules, classes: d.board!.classes } };
    const bad = checkBoard(same).filter((r) => /short|clearance/.test(r.rule) && r.level === "error");
    expect(bad.map((r) => JSON.stringify(r)).join("\n")).toBe("");
  });

  it("is quick enough to run on every step of a drag", () => {
    const d = shield();
    const parts = pieces(d)[0]!.parts;
    const t0 = performance.now();
    for (let i = 0; i < 20; i += 1) insideCopper(d, parts);
    const each = (performance.now() - t0) / 20;
    console.log(`insideCopper: ${each.toFixed(1)} ms on ${d.board!.tracks.length} tracks, ${d.board!.vias.length} vias`);
    expect(each).toBeLessThan(40);
  });
});
