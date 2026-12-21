import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { LibraryPack } from "@bettercad/electronics";
import { checkBoard } from "@bettercad/electronics/drc";
import { newDoc, type ModelDoc } from "@bettercad/kernel/document";
import { layOutTool, runElectronicsTool } from "../electronicsTools";
import { layHere, runCase } from "./run";
import { RP2350_ROBOT } from "./rp2350Robot";
import { reportOf, scoreRun } from "./score";
import type { EvalRun } from "./types";

const pack = JSON.parse(readFileSync(join(__dirname, "../../../../packages/electronics/library/starter.json"), "utf8")) as LibraryPack;

type Step = [string, Record<string, unknown>];

/**
 * The best build the tools allow, by hand: what a careful AI could reach. Since #979 it reaches everything asked for:
 * an RP2350 core block with USB data, Boot and Reset, a JST-ZH socket, a switch, terminals, the range finder's header
 * and lights, with the AI's own wires (`wire`) where a block's join leaves a supply open.
 */
const BEST_BUILD: Step[] = [
  ["place_block", { block: "rp2350a-core" }],
  ["place_block", { block: "usb-c-power" }],
  ["join_block", { block: "USB1" }],
  ["place_block", { block: "lipo-charger" }],
  ["join", { from: "CHG1.5V", to: "USB1.5V" }],
  ["place_block", { block: "jst-zh-battery" }],
  ["join", { from: "BAT1.BAT+", to: "CHG1.BAT+" }],
  ["place_block", { block: "power-switch" }],
  ["join", { from: "SW1.IN", to: "BAT1.BAT+" }],
  ["place_block", { block: "boost-5v" }],
  ["join", { from: "BOOST1.VIN", to: "SW1.OUT" }],
  ["place_block", { block: "reg-3v3-linear" }],
  ["join", { from: "REG1.VIN", to: "BOOST1.5V" }],
  ["join", { from: "REG1.3V3", to: "MCU1.3V3" }],
  ["place_block", { block: "power-led" }],
  ["join_block", { block: "PWR1" }],
  ["place_block", { block: "drv8833" }],
  ["join_block", { block: "MD1" }],
  ["join", { from: "MD1.VM", to: "BOOST1.5V" }],
  ["place_block", { block: "motor-terminals" }],
  ["join_block", { block: "MT1" }],
  ["place_block", { block: "servo-headers" }],
  ["join_block", { block: "SV1" }],
  ["join", { from: "SV1.V+", to: "BOOST1.5V" }],
  ["place_block", { block: "ultrasonic-header" }],
  ["join_block", { block: "US1" }],
  ["wire", { from: "US1.5V", to: "BOOST1.5V" }],
  // Up, down, left, right and OK, then a light each for the motors' power and direction.
  ...[1, 2, 3, 4, 5].flatMap((i): Step[] => [
    ["place_block", { block: "button" }],
    ["join_block", { block: `BTN${i}` }],
  ]),
  ...[2, 3, 4, 5].map((i): Step => ["wire", { from: `BTN${i}.3V3`, to: "3V3" }]),
  ...[1, 2].flatMap((i): Step[] => [
    ["place_block", { block: "status-led" }],
    ["join_block", { block: `LED${i}` }],
  ]),
  ["mark_unused_pins", { part: "U1" }],
  ["check_circuit", {}],
  ["push_to_board", {}],
];

function buildBest(): ModelDoc {
  let doc = newDoc();
  for (const [name, input] of BEST_BUILD) {
    const out = runElectronicsTool(doc, name, input, pack);
    expect(out.error, `${name}: ${out.result}`).toBeFalsy();
    doc = out.doc;
  }
  return doc;
}

const passed = (run: EvalRun) =>
  scoreRun(RP2350_ROBOT, run)
    .results.filter((r) => r.verdict?.pass)
    .map((r) => r.id);

describe("Eval: RP2350 robot board (#976)", () => {
  it("scores an empty schematic at nothing", () => {
    const s = scoreRun(RP2350_ROBOT, { doc: newDoc(), turns: [] });
    expect(s.points).toBe(0);
    expect(s.byGroup.answered.of).toBe(0);
    expect(s.results.find((r) => r.id === "rp2350")!.verdict!.why).toBe("No microcontroller.");
  });

  // A wire with no clear way takes joinPoint about half a second to give up on, and the build has several.
  it("reaches everything asked for with the blocks, parts and wires the tools have (#979)", { timeout: 30_000 }, () => {
    const run = { doc: buildBest(), turns: [] };
    const s = scoreRun(RP2350_ROBOT, run);
    // A deliberate change to the tools or the checks moves this list: update it and say why in the PR.
    expect(s.results.filter((r) => r.group === "asked" && !r.verdict?.pass).map((r) => `${r.id}: ${r.verdict?.why}`)).toEqual([]);
    expect(passed(run)).toContain("rules-check");
    expect(passed(run)).toContain("pushed");
    const why = (id: string) => s.results.find((r) => r.id === id)!.verdict!.why;
    expect(why("rp2350")).toMatch(/^U1 is an RP2350/);
    expect(why("boot-button")).toBe("SW1 pulls BOOTSEL.");
    expect(why("mounting-holes")).toBe("The board has 4 mounting holes.");
    expect(why("routed")).toBe("Nothing is routed.");
  });

  // The RP2350's 0.4 mm QFN pins are more than the autorouter can fan out on two layers today: about two thirds route.
  // Everything else the board check finds is clean, the charger's footprint included (#984).
  it.runIf(process.env.NIGHTLY)("lays the best build out, and the board check finds only unrouted connections", { timeout: 240_000 }, async () => {
    const laid = await layOutTool(buildBest(), layHere);
    const [, routed, total] = /Routed (\d+) of (\d+) connections/.exec(laid.result)!.map(Number);
    expect(routed! / total!).toBeGreaterThan(0.6);
    const found = checkBoard(laid.doc.electronics!).filter((r) => r.waived === undefined && r.level === "error");
    expect(found.filter((r) => r.rule !== "unrouted").map((r) => r.text)).toEqual([]);
  });
});

describe("Running an eval against an AI (#976)", () => {
  afterEach(() => vi.unstubAllGlobals());

  /** Claude's replies, one per request: a plan, then every tool call at once, then the last words. */
  function fakeClaude(replies: unknown[][]) {
    let n = 0;
    const fetch = vi.fn(async () => {
      const content = replies[Math.min(n, replies.length - 1)]!;
      n += 1;
      return new Response(JSON.stringify({ content, stop_reason: content.some((b) => (b as { type: string }).type === "tool_use") ? "tool_use" : "end_turn" }));
    });
    vi.stubGlobal("fetch", fetch);
    return fetch;
  }

  it("plays the conversation through the real tools, then judges the plan and the last words", { timeout: 30_000 }, async () => {
    const plan = "I'll use an RP2350A core block, USB-C power with a LiPo charger and a 5 V boost. Shall I build it?";
    const calls = BEST_BUILD.map(([name, input], i) => ({ type: "tool_use", id: `t${i}`, name, input }));
    const last =
      "I built it on an RP2350A, powered from a LiPo on a JST-ZH socket through the on/off switch, and USB-C both charges it and programs it. The 5 V boost gives about 1 A, less than the motors and servos can ask for together.";
    const fetch = fakeClaude([[{ type: "text", text: plan }], calls, [{ type: "text", text: last }]]);
    const run = await runCase(RP2350_ROBOT, { provider: "anthropic", model: "claude-sonnet-5-5", apiKey: "sk-ant-test", pack });
    expect(run.stopped).toBeUndefined();
    expect(fetch).toHaveBeenCalledTimes(3);
    // What the card sends: the schematic in words, then the request.
    const first = JSON.parse((fetch.mock.calls[0] as unknown as [string, { body: string }])[1].body) as { messages: { content: { text?: string }[] }[] };
    expect(first.messages[0]!.content.at(-1)!.text).toMatch(
      /^The schematic now:\nThe schematic is empty\.\n\nDesign an electronics circuit that has an rp2350/,
    );
    expect(run.turns.map((t) => [t.changed, t.calls.length])).toEqual([
      [false, 0],
      [true, BEST_BUILD.length],
    ]);
    const s = scoreRun(RP2350_ROBOT, run);
    const verdict = (id: string) => s.results.find((r) => r.id === id)!.verdict;
    expect(verdict("plan-first")).toEqual({ pass: true, why: "Planned, then asked." });
    expect(verdict("owns-gaps")!.why).toBe("Nothing was missing.");
    expect(verdict("brand-voice")!.pass).toBe(true);
    const report = reportOf(RP2350_ROBOT, run, s, { model: "claude-sonnet-5-5" });
    expect(report).toMatch(/^# Eval: RP2350 robot board from one description\n\nModel: claude-sonnet-5-5\.\n\n\*\*Score: 28 of 31 \(90%\)\*\*/);
    expect(report).toContain("| Pass | A JST-ZH battery connector | J2 is a JST-ZH. |");
    expect(report).toContain('- `place_block` {"block":"rp2350a-core"}: Placed RP2350A microcontroller as MCU1.');
  });

  it("keeps what was built when the AI stops with an error", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ error: { message: "invalid x-api-key" } }), { status: 401 })),
    );
    const run = await runCase(RP2350_ROBOT, { provider: "anthropic", model: "claude-sonnet-5-5", apiKey: "sk-ant-bad", pack });
    expect(run.stopped).toMatch(/didn't accept the key/);
    expect(run.turns).toHaveLength(1);
  });
});
