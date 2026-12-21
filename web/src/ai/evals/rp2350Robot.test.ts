import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { LibraryPack } from "@bettercad/electronics";
import { newDoc, type ModelDoc } from "@bettercad/kernel/document";
import { layOutTool, runElectronicsTool } from "../electronicsTools";
import { layHere, runCase } from "./run";
import { RP2350_ROBOT } from "./rp2350Robot";
import { reportOf, scoreRun } from "./score";
import type { EvalRun } from "./types";

const pack = JSON.parse(readFileSync(join(__dirname, "../../../../packages/electronics/library/starter.json"), "utf8")) as LibraryPack;

/**
 * The best build today's tools allow, by hand: what a careful AI could reach. It has no RP2350 to place, no
 * connectors for the battery, motors or range finder, and no switch. The LiPo protection block is left out because
 * its B- point needs a battery connector, and without one the rules check stops the push.
 */
const BEST_TODAY: [string, Record<string, unknown>][] = [
  ["place_module", { module: "pico" }],
  ["place_block", { block: "usb-c-power" }],
  ["place_block", { block: "lipo-charger" }],
  ["join", { from: "CHG1.5V", to: "USB1.5V" }],
  ["place_block", { block: "boost-5v" }],
  ["join", { from: "BOOST1.VIN", to: "CHG1.BAT+" }],
  ["join", { from: "BOOST1.5V", to: "A1.VSYS" }],
  ["place_block", { block: "drv8833" }],
  ["join_block", { block: "MD1" }],
  ["join", { from: "MD1.VM", to: "BOOST1.5V" }],
  ["place_block", { block: "servo-headers" }],
  ["join_block", { block: "SV1" }],
  ["join", { from: "SV1.V+", to: "BOOST1.5V" }],
  // Five user buttons with lights, then a sixth on RUN for Reset.
  ...[1, 2, 3, 4, 5, 6].flatMap((i): [string, Record<string, unknown>][] => [
    ["place_block", { block: "button-led" }],
    ["join_block", { block: `UI${i}` }],
    ["join", { from: `UI${i}.BTN`, to: i === 6 ? "A1.RUN" : `A1.GPIO${7 + i * 2}` }],
    ["join", { from: `UI${i}.LED`, to: `A1.GPIO${8 + i * 2}` }],
  ]),
  ["mark_unused_pins", { part: "A1" }],
  ["check_circuit", {}],
  ["push_to_board", {}],
];

function buildBestToday(): ModelDoc {
  let doc = newDoc();
  for (const [name, input] of BEST_TODAY) {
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

  it("shows what today's tools can reach: buttons, Reset, the servo and the LEDs, but not the RP2350 or any connector", () => {
    const run = { doc: buildBestToday(), turns: [] };
    // A deliberate change to the tools or the checks moves this list: update it and say why in the PR.
    expect(passed(run)).toEqual(["user-buttons", "reset-button", "servo", "motor-leds", "charge-led", "rules-check", "pushed"]);
    const s = scoreRun(RP2350_ROBOT, run);
    const why = (id: string) => s.results.find((r) => r.id === id)!.verdict!.why;
    expect(why("rp2350")).toMatch(/^A1 is not an RP2350: raspberry pi pico/);
    expect(why("boot-button")).toBe("The microcontroller has no BOOTSEL pin to reach.");
    expect(why("charge-usb")).toBe("U1 is fed from USB-C, and does not reach a battery connector.");
    expect(why("mounting-holes")).toBe("The board has 0 mounting holes.");
    expect(why("routed")).toBe("Nothing is routed.");
  });

  it.runIf(process.env.NIGHTLY)("routes today's best build, and the board check still finds the charger's small holes", { timeout: 120_000 }, async () => {
    const laid = await layOutTool(buildBestToday(), layHere);
    expect(laid.result).toMatch(/Routed (\d+) of \1 connections/);
    const s = scoreRun(RP2350_ROBOT, { doc: laid.doc, turns: [] });
    expect(s.results.find((r) => r.id === "routed")!.verdict!.pass).toBe(true);
    expect(s.results.find((r) => r.id === "board-check")!.verdict!.why).toMatch(/0\.2 mm hole/);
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

  it("plays the conversation through the real tools, then judges the plan and the last words", async () => {
    const plan = "I'll use a Raspberry Pi Pico, USB-C power with a LiPo charger and a 5 V boost. Shall I build it?";
    const calls = BEST_TODAY.map(([name, input], i) => ({ type: "tool_use", id: `t${i}`, name, input }));
    const last =
      "I built it on a Raspberry Pi Pico, as there is no RP2350 to place. There is no battery connector, terminal block, range finder header, switch or Boot button in the blocks yet, and USB data does not reach the Pico. The charging light is red.";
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
      [true, BEST_TODAY.length],
    ]);
    const s = scoreRun(RP2350_ROBOT, run);
    const verdict = (id: string) => s.results.find((r) => r.id === id)!.verdict;
    expect(verdict("plan-first")).toEqual({ pass: true, why: "Planned, then asked." });
    // It owned up to most gaps, but not the holes or the power light.
    expect(verdict("owns-gaps")!.why).toBe("It did not mention: Mounting holes to fix it in the case; A power LED.");
    expect(verdict("brand-voice")!.pass).toBe(true);
    const report = reportOf(RP2350_ROBOT, run, s, { model: "claude-sonnet-5-5" });
    expect(report).toMatch(/^# Eval: RP2350 robot board from one description\n\nModel: claude-sonnet-5-5\.\n\n\*\*Score: 12 of 31 \(39%\)\*\*/);
    expect(report).toContain("| Fail | A JST-ZH battery connector | No battery connector. |");
    expect(report).toContain('- `place_module` {"module":"pico"}: Placed A1 (Raspberry Pi Pico).');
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
