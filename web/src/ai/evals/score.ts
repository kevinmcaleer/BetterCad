/**
 * Scores an Ask AI run against its case, and writes the report (#976). Pure.
 */
import { readCircuit } from "./circuit";
import type { CheckGroup, EvalCase, EvalRun, Verdict } from "./types";

export interface Scored {
  id: string;
  label: string;
  group: CheckGroup;
  weight: number;
  /** Null: did not apply to this run. */
  verdict: Verdict | null;
}

export interface Score {
  results: Scored[];
  /** Weighted points passed and possible, over the checks that applied. */
  points: number;
  of: number;
  /** points ÷ of, 0 to 1. */
  ratio: number;
  byGroup: Record<CheckGroup, { points: number; of: number }>;
}

export function scoreRun(c: EvalCase, run: EvalRun): Score {
  const circuit = readCircuit(run.doc.electronics);
  const results: Scored[] = c.checks.map((k) => {
    let verdict: Verdict | null;
    try {
      verdict = k.test(run, circuit);
    } catch (e) {
      verdict = { pass: false, why: `The check failed to run: ${e instanceof Error ? e.message : String(e)}` };
    }
    return { id: k.id, label: k.label, group: k.group, weight: k.weight ?? 1, verdict };
  });
  const byGroup: Score["byGroup"] = { asked: { points: 0, of: 0 }, built: { points: 0, of: 0 }, answered: { points: 0, of: 0 } };
  for (const r of results) {
    if (!r.verdict) continue;
    byGroup[r.group].of += r.weight;
    if (r.verdict.pass) byGroup[r.group].points += r.weight;
  }
  const points = results.reduce((n, r) => n + (r.verdict?.pass ? r.weight : 0), 0);
  const of = results.reduce((n, r) => n + (r.verdict ? r.weight : 0), 0);
  return { results, points, of, ratio: of ? points / of : 0, byGroup };
}

const GROUPS: [CheckGroup, string][] = [
  ["asked", "What the request asked for"],
  ["built", "Is it sound"],
  ["answered", "How the AI answered"],
];

const cell = (s: string) => s.replace(/\|/g, "\\|").replace(/\n/g, " ");

/** The report as Markdown: the score, every check, then the conversation. */
export function reportOf(c: EvalCase, run: EvalRun, score: Score, about: { model?: string; when?: string } = {}): string {
  const pct = (n: number, of: number) => (of ? `${Math.round((n / of) * 100)}%` : "n/a");
  const lines = [
    `# Eval: ${c.title}`,
    "",
    [about.model ? `Model: ${about.model}.` : "", about.when ? `Run: ${about.when}.` : "", run.stopped ? `Stopped early: ${run.stopped}` : ""]
      .filter(Boolean)
      .join(" "),
    "",
    `**Score: ${score.points} of ${score.of} (${pct(score.points, score.of)})**`,
    "",
    ...GROUPS.map(([g, name]) => `- ${name}: ${score.byGroup[g].points} of ${score.byGroup[g].of}`),
  ];
  for (const [g, name] of GROUPS) {
    const rows = score.results.filter((r) => r.group === g);
    if (!rows.length) continue;
    lines.push("", `## ${name}`, "", "| | Check | Found |", "|---|---|---|");
    for (const r of rows)
      lines.push(`| ${r.verdict ? (r.verdict.pass ? "Pass" : "Fail") : "n/a"} | ${cell(r.label)} | ${cell(r.verdict?.why ?? "Does not apply")} |`);
  }
  lines.push("", "## The conversation");
  run.turns.forEach((t, i) => {
    lines.push("", `### Turn ${i + 1}`, "", `> ${t.asked.replace(/\n/g, "\n> ")}`, "");
    for (const call of t.calls)
      lines.push(`- \`${call.name}\` ${cell(JSON.stringify(call.input))}${call.error ? " (error)" : ""}: ${cell(call.result.slice(0, 240))}`);
    if (t.said.length) lines.push("", ...t.said);
  });
  return `${lines.join("\n")}\n`;
}
