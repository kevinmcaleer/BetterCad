import { describe, expect, it } from "vitest";
import { blockWords, causes, fixGroup, groupChecks } from "./checkGroups";
import type { CheckResult } from "./erc";
import { boardPads } from "./board";
import { checkBoard } from "./pcb/drc";
import { addTrack, setPlacement } from "./pcb/route";
import { robotBlocksBoard } from "./sampleBlocks";
import { outlineBox } from "./sync";

const result = (rule: string, n: number, more: Partial<CheckResult<string>> = {}): CheckResult<string> => ({
  rule,
  level: "error",
  key: `${rule}:${n}`,
  text: `Result ${n} of ${rule}.`,
  fix: "Do something.",
  parts: [],
  ...more,
});

describe("check results by cause (#940)", () => {
  it("folds a rule's results into one line, errors first, and leaves a single result in its own words", () => {
    const groups = groupChecks([
      result("silk-pad", 1, { level: "warning" }),
      result("unrouted", 1),
      result("unrouted", 2),
      result("unrouted", 3),
      result("edge", 1),
      result("silk-pad", 2, { level: "warning" }),
    ]);
    expect(groups.map((g) => [g.rule, g.title, g.results.length])).toEqual([
      ["unrouted", "The board is not routed yet: 3 nets to join.", 3],
      ["edge", "Result 1 of edge.", 1],
      ["silk-pad", "Silkscreen is printed over 2 pads.", 2],
    ]);
    expect(groups[0]!.fix).toBe("route");
    expect(groups[1]!.fix).toBe("grow-board");
    expect(groups[2]!.fix).toBeUndefined();
  });

  it("leaves waived results out, and counts causes for the meter", () => {
    const list = [result("unrouted", 1), result("unrouted", 2, { waived: "Later" }), result("silk-pad", 1, { level: "warning" })];
    expect(groupChecks(list)[0]!.results).toHaveLength(1);
    expect(causes(list)).toEqual({ errors: 1, warnings: 1 });
    expect(causes([])).toEqual({ errors: 0, warnings: 0 });
  });

  it("names a rule it has no line for by its label", () => {
    const groups = groupChecks([result("odd", 1), result("odd", 2)], () => "Something odd");
    expect(groups[0]!.title).toBe("Something odd: 2 places.");
  });

  it("the robot board, just pushed, shows a handful of lines and not one for each net", () => {
    const d = robotBlocksBoard();
    const all = checkBoard(d);
    expect(all.length).toBeGreaterThan(40);
    expect(groupChecks(all).length).toBeLessThan(10);
  });

  it("moves parts that are off the board back onto it, in one change", () => {
    const pushed = robotBlocksBoard();
    const part = pushed.board!.placements[0]!.part;
    const d = setPlacement(pushed, part, { x: -80, y: -80 });
    const off = groupChecks(checkBoard(d)).find((g) => g.rule === "off-board")!;
    expect(off.fix).toBe("move-on");
    const next = fixGroup(d, off);
    expect(typeof next).not.toBe("string");
    const after = groupChecks(checkBoard(next as typeof d));
    expect(after.find((g) => g.rule === "off-board")).toBeUndefined();
    expect((next as typeof d).board!.synced).toEqual(d.board!.synced);
  });

  it("grows a plain board so copper near its edge clears it, and says no for a long way over or a shaped board", () => {
    const pushed = robotBlocksBoard();
    const box = outlineBox(pushed.board!);
    const net = pushed.board!.placements.length ? boardPads(pushed)[0]!.net : "";
    // A track 0.1 mm inside the right edge, and one 0.4 mm over the top.
    let d = addTrack(pushed, net, "top", [
      [box.x2 - 0.2, 5],
      [box.x2 - 0.2, 9],
    ]);
    d = addTrack(d, net, "top", [
      [20, box.y2 + 0.3],
      [24, box.y2 + 0.3],
    ]);
    const edge = groupChecks(checkBoard(d)).find((g) => g.rule === "edge")!;
    expect(edge.fix).toBe("grow-board");
    const next = fixGroup(d, edge) as typeof d;
    expect(typeof next).not.toBe("string");
    expect(groupChecks(checkBoard(next)).find((g) => g.rule === "edge")).toBeUndefined();
    const grown = outlineBox(next.board!);
    expect([grown.x1, grown.y1]).toEqual([box.x1, box.y1]);
    expect(grown.x2 - box.x2).toBeGreaterThan(0);
    expect(grown.x2 - box.x2).toBeLessThan(1);
    expect(grown.y2 - box.y2).toBeLessThan(1.5);
    // Nothing on the board moved.
    expect(next.board!.placements).toEqual(d.board!.placements);

    const far = addTrack(pushed, net, "top", [
      [20, box.y2 + 3],
      [20, box.y2 + 9],
    ]);
    expect(
      fixGroup(
        far,
        groupChecks(checkBoard(far)).find((g) => g.rule === "edge")!,
      ),
    ).toMatch(/long way over the edge/);
    const shaped = { ...d, board: { ...d.board!, outlineFrom: { kind: "sketch", sketch: "s1" } as never } };
    expect(fixGroup(shaped, edge)).toMatch(/takes its shape from the model/);
  });

  it("widens tracks that are narrower than the rules allow", () => {
    const pushed = robotBlocksBoard();
    const min = pushed.board!.rules.minTrackWidth;
    const d = addTrack(
      pushed,
      "",
      "top",
      [
        [5, 5],
        [9, 5],
      ],
      min / 2,
    );
    const narrow = groupChecks(checkBoard(d)).find((g) => g.rule === "track-width")!;
    expect(narrow.fix).toBe("widen");
    const next = fixGroup(d, narrow) as typeof d;
    expect(next.board!.tracks.every((t) => t.width >= min)).toBe(true);
  });

  it("reads a block's own nets by the block's name on the sheet", () => {
    const d = robotBlocksBoard();
    const block = d.sheets.flatMap((s) => s.groups ?? []).find((g) => g.block)!;
    const words = blockWords(d);
    expect(words(`${block.block!.tag}.FB has only one pin.`)).toBe(`${block.name}, FB has only one pin.`);
    expect(words("GND is fine.")).toBe("GND is fine.");
  });
});
