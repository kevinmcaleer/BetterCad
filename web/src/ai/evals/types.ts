/**
 * ASK AI EVALS (#976)
 * =============================================================================
 *
 * An eval is a request a person might type into Ask AI, the follow-up answers they would give, and checks on what
 * came out: the circuit, the board, and what the AI told them. `npm run eval:ai` sends it to a real AI with your own
 * key and scores the result (web/scripts/eval-ai.ts); the checks themselves are pure and tested without an AI.
 */
import type { ModelDoc } from "@bettercad/kernel/document";
import type { Circuit } from "./circuit";

/** One tool call the AI made, and what it was told. */
export interface EvalCall {
  name: string;
  input: unknown;
  result: string;
  error?: boolean;
}

/** One message from the person and everything the AI did with it. */
export interface EvalTurn {
  asked: string;
  /** The AI's words, in order. */
  said: string[];
  calls: EvalCall[];
  /** True when the turn changed the document. */
  changed: boolean;
}

export interface EvalRun {
  doc: ModelDoc;
  turns: EvalTurn[];
  /** Why the run ended early: an AI error, or too many rounds. */
  stopped?: string;
}

export interface Verdict {
  pass: boolean;
  /** What was found, in a line: shown in the report either way. */
  why: string;
}

export type CheckGroup = "asked" | "built" | "answered";

export interface EvalCheck {
  id: string;
  /** The requirement, in the person's words where it can be. */
  label: string;
  /** asked: something the request names. built: the schematic and board are sound. answered: how the AI spoke. */
  group: CheckGroup;
  /** How much it counts; 1 unless said. */
  weight?: number;
  /** Words that name this requirement in the AI's last answer, so a gap it owns up to can be told from one it hid. */
  named?: RegExp;
  /** Null when the check does not apply to this run (a scripted run has no words to judge). */
  test: (run: EvalRun, c: Circuit) => Verdict | null;
}

export interface EvalCase {
  id: string;
  title: string;
  workspace: "electronics";
  /** What the person types, in order: the request, then the answer to the AI's plan. */
  turns: string[];
  checks: EvalCheck[];
}
