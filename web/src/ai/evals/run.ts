/**
 * Runs an eval case against a real AI, as the Ask AI card would (#976): the same tools, fixed instructions and
 * "The schematic now:" in front of each message. Laying the board out runs in this thread, not the router's worker.
 */
import type { ElectronicsDesign, LibraryPack } from "@bettercad/electronics";
import { layOut } from "@bettercad/electronics/pcb/layout";
import { newDoc } from "@bettercad/kernel/document";
import { ELECTRONICS_PROMPT, ELECTRONICS_TOOLS, describeCircuit, layOutTool, runElectronicsTool, secondOpinionTool, type LaidOut } from "../electronicsTools";
import { ask, type ProviderId } from "../providers";
import type { EvalCase, EvalRun, EvalTurn } from "./types";

/** Lays a board out as the router's worker does. */
export async function layHere(d: ElectronicsDesign): Promise<LaidOut> {
  const r = layOut(d);
  const { tracks, vias, pours } = r.design.board!;
  return {
    copper: { tracks, vias, pours },
    routed: r.routed,
    total: r.total,
    lost: [...new Set(r.failed.map((f) => f.net))],
    poured: r.poured,
    stitched: r.stitched,
    ...(r.ground ? { ground: r.ground } : {}),
  };
}

export interface RunOptions {
  provider: ProviderId;
  model: string;
  apiKey: string;
  pack: LibraryPack;
  /** Told of each step as it happens, for a live log. */
  log?: (line: string) => void;
}

export async function runCase(c: EvalCase, o: RunOptions): Promise<EvalRun> {
  let doc = newDoc();
  const history: unknown[] = [];
  const turns: EvalTurn[] = [];
  const log = o.log ?? (() => undefined);
  for (const asked of c.turns) {
    const turn: EvalTurn = { asked, said: [], calls: [], changed: false };
    turns.push(turn);
    log(`> ${asked.slice(0, 100)}`);
    try {
      await ask(o.provider, {
        apiKey: o.apiKey,
        model: o.model,
        history,
        tools: ELECTRONICS_TOOLS,
        system: ELECTRONICS_PROMPT,
        text: `The schematic now:\n${describeCircuit(doc)}\n\n${asked}`,
        pictures: [],
        signal: new AbortController().signal,
        onText: (t) => {
          turn.said.push(t.trim());
          log(`AI: ${t.trim().slice(0, 200)}`);
        },
        onTool: async (name, input) => {
          const out =
            name === "lay_out_board"
              ? await layOutTool(doc, layHere)
              : name === "second_opinion"
                ? await secondOpinionTool(doc, (system, text, tools, onTool) =>
                    ask(o.provider, {
                      apiKey: o.apiKey,
                      model: o.model,
                      history: [],
                      text,
                      pictures: [],
                      signal: new AbortController().signal,
                      system,
                      tools,
                      onText: () => undefined,
                      onTool,
                    }),
                  )
                : runElectronicsTool(doc, name, input, o.pack);
          if (out.doc !== doc) turn.changed = true;
          doc = out.doc;
          turn.calls.push({ name, input, result: out.result, ...(out.error ? { error: true } : {}) });
          log(`  ${name} ${JSON.stringify(input)}${out.error ? " ERROR" : ""}: ${out.result.slice(0, 120)}`);
          return out;
        },
      });
    } catch (e) {
      return { doc, turns, stopped: e instanceof Error ? e.message : String(e) };
    }
  }
  return { doc, turns };
}
