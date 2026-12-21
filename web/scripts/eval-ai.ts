/**
 * Runs Ask AI evals against a real AI with your own key (#976), and scores them.
 *
 *   ANTHROPIC_API_KEY=sk-ant-… npm run eval:ai -- --case rp2350-robot --runs 3
 *
 * Options: --case <id> (default: all), --provider anthropic|openai|gemini (default anthropic; keys from
 * ANTHROPIC_API_KEY, OPENAI_API_KEY or GEMINI_API_KEY), --model <id> (default: the provider's default in Ask AI),
 * --runs <n> (default 1: an AI answers differently each time, so a few runs give a fairer score), --out <dir>
 * (default eval-results/ at the top of the repo, which git ignores), --quiet.
 *
 * For each run it writes <case>-<time>-<n>.md (score, every check, the conversation) and .bcad (open it in BetterCad
 * to see the circuit), then prints one line per run and the average.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { LibraryPack } from "@bettercad/electronics";
import { saveBcad } from "@bettercad/kernel/bcad";
import { PROVIDERS, type ProviderId } from "../src/ai/providers";
import { CASES } from "../src/ai/evals/cases";
import { runCase } from "../src/ai/evals/run";
import { reportOf, scoreRun } from "../src/ai/evals/score";

const repo = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const args = process.argv.slice(2);
const opt = (name: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const KEYS: Record<ProviderId, string> = { anthropic: "ANTHROPIC_API_KEY", openai: "OPENAI_API_KEY", gemini: "GEMINI_API_KEY" };

const provider = (opt("provider") ?? "anthropic") as ProviderId;
const info = PROVIDERS.find((p) => p.id === provider);
if (!info) {
  console.error(`No provider ${provider}. Use one of ${PROVIDERS.map((p) => p.id).join(", ")}.`);
  process.exit(2);
}
const apiKey = process.env[KEYS[provider]];
if (!apiKey) {
  console.error(`Set ${KEYS[provider]} to your own ${info.label} key. The eval calls the AI the way Ask AI does, and your account pays for it.`);
  process.exit(2);
}
const model = opt("model") ?? info.defaultModel;
const runs = Math.max(1, Number(opt("runs") ?? 1));
const wanted = opt("case");
const cases = wanted ? CASES.filter((c) => c.id === wanted) : CASES;
if (!cases.length) {
  console.error(`No case ${wanted}. Cases: ${CASES.map((c) => c.id).join(", ")}.`);
  process.exit(2);
}
const out = opt("out") ?? join(repo, "eval-results");
mkdirSync(out, { recursive: true });
const pack = JSON.parse(readFileSync(join(repo, "packages/electronics/library/starter.json"), "utf8")) as LibraryPack;
const quiet = args.includes("--quiet");
const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-");

for (const c of cases) {
  const ratios: number[] = [];
  for (let n = 1; n <= runs; n += 1) {
    console.log(`\n${c.title}: run ${n} of ${runs} on ${model}`);
    const run = await runCase(c, { provider, model, apiKey, pack, ...(quiet ? {} : { log: (l) => console.log(l) }) });
    const score = scoreRun(c, run);
    ratios.push(score.ratio);
    const base = join(out, `${c.id}-${stamp}-${n}`);
    writeFileSync(`${base}.md`, reportOf(c, run, score, { model: `${info.label} ${model}`, when: new Date().toISOString() }));
    writeFileSync(`${base}.bcad`, saveBcad(run.doc, { id: `eval-${c.id}-${n}`, created: new Date().toISOString(), now: new Date() }));
    const failed = score.results.filter((r) => r.verdict && !r.verdict.pass).map((r) => r.id);
    console.log(
      `Score ${score.points} of ${score.of} (${Math.round(score.ratio * 100)}%)${run.stopped ? `. Stopped: ${run.stopped.replace(/\.+$/, "")}` : ""}. Failed: ${failed.join(", ") || "none"}.`,
    );
    console.log(`Report: ${base}.md`);
  }
  if (runs > 1) console.log(`\n${c.title}: average ${Math.round((ratios.reduce((a, b) => a + b, 0) / runs) * 100)}% over ${runs} runs.`);
}
