import { describe, expect, it } from "vitest";
import { ratsnest } from "../board";
import { lookup } from "../blocks.test";
import { buildBlock, placeBlock } from "../blocks";
import { STARTER_BLOCKS } from "../library/blocks";
import { emptyDesign } from "../model";
import { netlist } from "../nets";
import { robotBlocksBoard } from "../sampleBlocks";
import { pushToBoard } from "../sync";
import { checkBoard } from "./drc";
import { groundNet, layOut } from "./layout";
import { boardState } from "./state";

const left = (d: Parameters<typeof boardState>[0]) => {
  const s = boardState(d);
  return ratsnest(s.pads, s.joined).length;
};
const errors = (d: Parameters<typeof checkBoard>[0]) => checkBoard(d).filter((r) => r.level === "error" && r.waived === undefined);

describe("lay it out (#934)", () => {
  it("pours ground on both sides, routes a block and joins the pours", () => {
    const spec = STARTER_BLOCKS.find((b) => b.id === "reg-3v3-linear")!;
    const start = pushToBoard(placeBlock(emptyDesign(), "sh1", buildBlock(spec, lookup), [0, 0]).design).design;
    expect(left(start)).toBeGreaterThan(0);
    const r = layOut(start);
    expect(r.ground).toBe(groundNet(netlist(start)));
    expect(r.poured).toBe(2);
    expect(r.design.board!.pours.map((p) => p.layer).sort()).toEqual(["bottom", "top"]);
    expect(r.failed).toEqual([]);
    expect(r.routed).toBe(r.total);
    expect(left(r.design)).toBe(0);
    expect(errors(r.design)).toEqual([]);
    // A second go has nothing to add: the pours are there, and so is every track.
    const again = layOut(r.design);
    expect(again).toMatchObject({ poured: 0, routed: 0, total: 0 });
    expect(again.design.board!.tracks).toEqual(r.design.board!.tracks);
  });

  it("only routes when the design has no ground by name", () => {
    const d = pushToBoard(emptyDesign()).design;
    expect(layOut(d)).toMatchObject({ poured: 0, stitched: 0, total: 0 });
    expect(layOut(d).ground).toBeUndefined();
  });
});

describe.skipIf(!process.env.NIGHTLY)("nightly: the robot board lays itself out (#934)", () => {
  it("reaches a clean board check with no track laid by hand", () => {
    const start = robotBlocksBoard();
    expect(left(start)).toBeGreaterThan(100);
    const r = layOut(start);
    expect(r.failed).toEqual([]);
    expect(left(r.design)).toBe(0);
    expect(errors(r.design)).toEqual([]);
    // The motor and supply nets were routed as wide as their current needs (#945).
    expect(checkBoard(r.design).filter((x) => x.rule === "track-amps")).toEqual([]);
    // One class for each width, the widest plain "Power".
    expect(r.design.board!.classes.map((c) => [c.name, c.trackWidth])).toEqual([
      ["Power", 0.4],
      ["Power, 0.35 mm", 0.35],
    ]);
  }, 300_000);
});
