import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { emptyDesign, type LibraryPack } from "@bettercad/electronics";
import { newDoc } from "@bettercad/kernel/document";
import { buildCircuit } from "../../electronics/recipe";
import { CASES } from "./cases";
import { JIGSAW_ROBOT, JIGSAW_ROBOT_PROMPT } from "./jigsawRobot";
import { scoreRun } from "./score";

const pack = JSON.parse(readFileSync(join(__dirname, "../../../../packages/electronics/library/starter.json"), "utf8")) as LibraryPack;

describe("Eval: a robot from one sentence (#1094)", () => {
  it("is Kev's sentence, and `npm run eval:ai -- --case jigsaw-robot` finds it", () => {
    expect(JIGSAW_ROBOT.turns[0]).toBe(JIGSAW_ROBOT_PROMPT);
    expect(CASES.map((c) => c.id)).toContain("jigsaw-robot");
  });

  it("scores an empty schematic at nothing", () => {
    const s = scoreRun(JIGSAW_ROBOT, { doc: newDoc(), turns: [] });
    expect(s.points).toBe(0);
    expect(s.results.find((r) => r.id === "brain")!.verdict!.why).toBe("No microcontroller.");
  });

  // The pieces Build a board picks for the same robot: every asked-for check can be met with today's blocks.
  it("is within reach of the blocks we have", { timeout: 30_000 }, () => {
    const built = buildCircuit(
      emptyDesign(),
      {
        brain: "pico-2",
        power: "lipo",
        parts: [
          { kind: "motor", qty: 2 },
          { kind: "distance", qty: 1 },
        ],
      },
      pack,
    );
    const s = scoreRun(JIGSAW_ROBOT, { doc: { ...newDoc(), electronics: built.design }, turns: [] });
    expect(s.results.filter((r) => r.group === "asked" && !r.verdict?.pass).map((r) => `${r.id}: ${r.verdict?.why}`)).toEqual([]);
    expect(s.results.find((r) => r.id === "rules-check")!.verdict!.pass).toBe(true);
  });
});
