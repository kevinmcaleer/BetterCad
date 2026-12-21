import { describe, expect, it } from "vitest";
import { blockWords, causes, fixGroup, groupChecks } from "./checkGroups";
import type { CheckResult } from "./erc";
import { checkBoard } from "./pcb/drc";
import { addTrack, setPlacement } from "./pcb/route";
import { robotBlocksBoard } from "./sampleBlocks";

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
    expect(groups[1]!.fix).toBeUndefined();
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
