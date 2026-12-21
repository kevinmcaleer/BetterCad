import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { check } from "./erc";
import type { ElectronicsDesign } from "./model";
import { checkBoard } from "./pcb/drc";
import { motorShield, robotHat } from "./sampleStandards";
import { standardOf } from "./standards";

const saved = (name: string): ElectronicsDesign =>
  JSON.parse(
    readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "fixtures", "electronics", `${name}.design.json`), "utf8"),
  ) as ElectronicsDesign;
const errors = (d: ElectronicsDesign) =>
  checkBoard(d)
    .filter((r) => r.level === "error" && r.waived === undefined)
    .map((r) => r.text);

/** The shield and HAT samples (#964): made from blocks on their standards, as the guide tells a beginner to. */
describe.each([
  ["motor-shield", motorShield, "arduino-uno-shield", 8],
  ["robot-hat", robotHat, "raspberry-pi-hat", 15],
] as const)("%s", (name, make, standard, parts) => {
  it("is joined with nothing wrong in the rules check, and pushed to a board that fits its standard", () => {
    const made = make(false);
    const d = made.design;
    expect(standardOf(d.board)?.id).toBe(standard);
    expect(d.parts).toHaveLength(parts);
    expect(check(d).filter((r) => r.waived === undefined)).toEqual([]);
    // Join it for me leaves only what is the person's to choose: where the motors go, and the pins nobody has to use.
    for (const line of made.left) expect(line).toMatch(/optional|the thing the block drives/);
    expect(
      checkBoard(d)
        .filter((r) => r.rule === "standard" || r.rule === "standard-advice" || r.rule === "off-board")
        .map((r) => r.text),
    ).toEqual([]);
  });

  it("ships laid out, with every connection routed and no errors in the board check", () => {
    const d = saved(name);
    expect(d.board!.tracks.length).toBeGreaterThan(20);
    expect(errors(d)).toEqual([]);
    expect(check(d).filter((r) => r.waived === undefined)).toEqual([]);
    // What is left is advice: names printed over pads, and one stretch of the motor supply that is still thin.
    expect(new Set(checkBoard(d).map((r) => r.rule))).toEqual(new Set(["silk-pad", "track-amps"]));
  });

  it.skipIf(!process.env.NIGHTLY)(
    "lays out again to the board that ships",
    () => {
      expect(make().design).toEqual(saved(name));
    },
    300_000,
  );
});
