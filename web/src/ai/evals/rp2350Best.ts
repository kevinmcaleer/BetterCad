import type { LibraryPack } from "@bettercad/electronics";
import { newDoc, type ModelDoc } from "@bettercad/kernel/document";
import { runElectronicsTool } from "../electronicsTools";

type Step = [string, Record<string, unknown>];

/**
 * The best build the tools allow, by hand: what a careful AI could reach. Since #979 it reaches everything asked for:
 * an RP2350 core block with USB data, Boot and Reset, a JST-ZH socket, a switch, terminals, the range finder's header
 * and lights, with the AI's own wires (`wire`) where a block's join leaves a supply open.
 */
export const BEST_BUILD: Step[] = [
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

/** Plays the best build through the real tools; a step that errors throws, naming the step. */
export function buildBest(pack: LibraryPack): ModelDoc {
  let doc = newDoc();
  for (const [name, input] of BEST_BUILD) {
    const out = runElectronicsTool(doc, name, input, pack);
    if (out.error) throw new Error(`${name}: ${out.result}`);
    doc = out.doc;
  }
  return doc;
}
