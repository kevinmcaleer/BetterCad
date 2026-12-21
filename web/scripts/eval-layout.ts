/**
 * Lays out the RP2350 robot eval's best build and prints one line of JSON: how many connections routed, of how many,
 * and the board check's errors other than unrouted ones. The nightly eval test runs this in its own process, because
 * the layout takes minutes. Run it by hand with `npx vite-node scripts/eval-layout.ts` in web/.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { LibraryPack } from "@bettercad/electronics";
import { checkBoard } from "@bettercad/electronics/drc";
import { layOutTool } from "../src/ai/electronicsTools";
import { layHere } from "../src/ai/evals/run";
import { buildBest } from "../src/ai/evals/rp2350Best";

const pack = JSON.parse(readFileSync(join(__dirname, "../../packages/electronics/library/starter.json"), "utf8")) as LibraryPack;
const laid = await layOutTool(buildBest(pack), layHere);
const [, routed, total] = (/Routed (\d+) of (\d+) connections/.exec(laid.result) ?? [0, 0, 0]).map(Number);
const errors = checkBoard(laid.doc.electronics!)
  .filter((r) => r.waived === undefined && r.level === "error" && r.rule !== "unrouted")
  .map((r) => r.text);
console.log(JSON.stringify({ routed, total, errors }));
