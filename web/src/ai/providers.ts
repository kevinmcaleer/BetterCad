/**
 * ASK AI: THE PROVIDERS (bring your own key, like Snakie)
 * =============================================================================
 *
 * The page calls the AI itself, with the person's own key, straight from their browser: no BetterCad server in
 * between, so BetterCad never sees the key, the question or the model. Each is called with `fetch`. Each provider runs the same loop: ask, run the tools the AI calls against the model,
 * send the results back, until it answers in words.
 *
 * History is kept in each provider's own form (the panel starts a new chat when the provider changes), so nothing
 * the AI sent is rewritten before it is sent back.
 */
import { SYSTEM_PROMPT, TOOLS, type AiTool } from "./tools";

export type ProviderId = "anthropic" | "openai" | "gemini";

export interface ModelChoice {
  id: string;
  label: string;
  /** A few words after the name in the setup's list, such as what it costs. */
  note?: string;
}

export interface ProviderInfo {
  id: ProviderId;
  /** What people call it. */
  label: string;
  models: ModelChoice[];
  defaultModel: string;
  keyHint: string;
  keyUrl: string;
  /** How this AI's keys start, to catch a pasted password or a key for another AI. */
  keyStart: string;
  /** Models this provider no longer lists, and what a saved choice of one moves to. */
  replaced?: Record<string, string>;
}

export const PROVIDERS: ProviderInfo[] = [
  {
    id: "anthropic",
    label: "Claude",
    models: [
      { id: "claude-opus-5-6", label: "Claude Opus 5.6" },
      { id: "claude-sonnet-5-6", label: "Claude Sonnet 5.6" },
      { id: "claude-fable-5-2", label: "Claude Fable 5.2", note: "most capable, twice the price" },
      { id: "claude-haiku-5-5", label: "Claude Haiku 5.5" },
    ],
    defaultModel: "claude-opus-5-6",
    replaced: { "claude-opus-5-5": "claude-opus-5-6", "claude-sonnet-5-5": "claude-sonnet-5-6" },
    keyHint: "Anthropic API key (sk-ant-…)",
    keyStart: "sk-ant-",
    keyUrl: "https://platform.claude.com/settings/keys",
  },
  {
    id: "openai",
    label: "ChatGPT",
    models: [{ id: "gpt-6.2-sol", label: "GPT-6.2 Sol" }],
    defaultModel: "gpt-6.2-sol",
    keyHint: "OpenAI API key (sk-…)",
    keyStart: "sk-",
    keyUrl: "https://platform.openai.com/api-keys",
  },
  {
    id: "gemini",
    label: "Gemini",
    models: [
      { id: "gemini-4-hydrogen", label: "Gemini 4 Hydrogen" },
      { id: "gemini-4-carbon", label: "Gemini 4 Carbon" },
    ],
    defaultModel: "gemini-4-hydrogen",
    keyHint: "Google AI Studio API key",
    keyStart: "AIza",
    keyUrl: "https://aistudio.google.com/app/apikey",
  },
];

export const providerInfo = (id: ProviderId) => PROVIDERS.find((p) => p.id === id) ?? PROVIDERS[0]!;

/** A picture sent with a question: a photo of a part, a sketch on paper. */
export interface Picture {
  /** "image/png", "image/jpeg", "image/webp" or "image/gif". */
  mediaType: string;
  /** Base64, without the data: prefix. */
  data: string;
  name: string;
}

/** What a tool tells the AI. */
export interface ToolSaid {
  result: string;
  error?: boolean;
}

/** What one round of the loop reports to the panel. */
export interface AgentEvents {
  /** Words from the AI, as each reply arrives. */
  onText: (text: string) => void;
  /** Runs a tool against the model and returns what to tell the AI. */
  onTool: (name: string, input: unknown) => ToolSaid | Promise<ToolSaid>;
  /** A request to the AI is about to go out: the wait for its reply starts. */
  onRound?: (round: number) => void;
}

export interface AskArgs extends AgentEvents {
  apiKey: string;
  model: string;
  /** The provider's own history, carried from turn to turn. Mutated: this turn is appended. */
  history: unknown[];
  /** The question, with the model's current state in front of it. */
  text: string;
  pictures: Picture[];
  signal: AbortSignal;
  /** The tools and fixed instructions for this answer, when they are not the model's own (the Electronics workspace, #946). */
  tools?: AiTool[];
  system?: string;
}

/** How many times the AI may call tools in one answer before it is stopped. A whole board, with its parts explained, ticked off and read again by a second reader, takes about 30. */
export const MAX_ROUNDS = 40;

export class AiError extends Error {
  /** The key itself was the problem: Ask AI opens its setup so it can be pasted again. */
  key?: boolean;
}

const keyError = (text: string) => Object.assign(new AiError(text), { key: true });

/**
 * Why a key can't be this AI's, or null if it could be. Browsers sometimes fill the key box with a saved password,
 * which the AI then turns down. (pure)
 */
export function keyProblem(provider: ProviderId, key: string): string | null {
  const info = providerInfo(provider);
  const k = key.trim();
  if (!k) return `Paste your ${info.label} key.`;
  if (/\s/.test(k)) return `That isn't a ${info.label} key: keys have no spaces.`;
  if (!k.startsWith(info.keyStart))
    return `That isn't a ${info.label} key: they start with ${info.keyStart}. Your browser may have filled in a saved password.`;
  return null;
}

/** A failed call, in words that say what to do next. (pure) */
export function explainAiError(err: unknown, label: string): Error {
  if (err instanceof AiError) return err;
  const msg = err instanceof Error ? err.message : String(err);
  const status = (err as { status?: number } | null)?.status;
  if (err instanceof DOMException && err.name === "AbortError") return new AiError("Stopped.");
  if (/aborted|abort/i.test(msg) && !status) return new AiError("Stopped.");
  if (/failed to fetch|networkerror|load failed|connection error/i.test(msg)) {
    return new AiError(`Couldn't reach ${label}. A school or work network may block AI sites: try another network.`);
  }
  // What the AI said, after "request failed (HTTP 401): ".
  const said = msg.includes("): ") ? msg.slice(msg.indexOf("): ") + 3) : "";
  if (status === 403) {
    return keyError(
      `${label} turned this key down for this request${said ? `: ${said}` : ""}. Check the key's workspace and model access, or paste another key.`,
    );
  }
  if (status === 401 || /\b401\b|invalid.?api.?key|authentication|API key not valid/i.test(msg)) {
    return keyError(
      `${label} didn't accept the key${said ? ` (${said})` : ""}. Paste it again: it may have been mistyped, revoked, or filled in by your browser.`,
    );
  }
  if (status === 429 || /\b429\b|rate.?limit|quota/i.test(msg)) {
    return new AiError(`${label} says you've hit your limit. Wait a minute, or check your plan and spending limit.`);
  }
  return new AiError(`${label} couldn't answer: ${msg}`);
}

export async function ask(provider: ProviderId, args: AskArgs): Promise<void> {
  const label = providerInfo(provider).label;
  try {
    if (provider === "openai") await askOpenAi(args);
    else if (provider === "gemini") await askGemini(args);
    else await askClaude(args);
  } catch (e) {
    throw explainAiError(e, label);
  }
}

// ── Claude ──────────────────────────────────────────────────────────────────

/** Models that take Anthropic's server-side fallback when they decline a request. */
const FALLBACK_MODELS = new Set(["claude-opus-5-6", "claude-sonnet-5-6", "claude-fable-5-2", "claude-opus-5-5", "claude-sonnet-5-5"]);

/** How hard Claude thinks. Opus and Sonnet do well at medium; Fable is tuned to start at high. */
const claudeEffort = (model: string): string => (model.startsWith("claude-fable") ? "high" : "medium");

interface ClaudeBlock {
  type: string;
  text?: string;
  id?: string;
  name?: string;
  input?: unknown;
}

/**
 * Claude's Messages API with `fetch`. The Anthropic SDK works in a browser but adds about 90 KB gzipped for the one
 * endpoint this page uses, so, as in Snakie, the page speaks it directly. `anthropic-dangerous-direct-browser-access`
 * is Anthropic's opt-in for a page calling the API with a key the person typed themselves.
 */
async function askClaude(args: AskArgs): Promise<void> {
  const history = args.history as { role: "user" | "assistant"; content: unknown[] }[];
  history.push({
    role: "user",
    content: [
      ...args.pictures.map((p) => ({ type: "image", source: { type: "base64", media_type: p.mediaType, data: p.data } })),
      { type: "text", text: args.text },
    ],
  });
  const list = args.tools ?? TOOLS;
  const tools = list.map((t, i) => ({
    name: t.name,
    description: t.description,
    input_schema: t.input_schema,
    // One cache breakpoint after the tools and the fixed instructions, which are the same every time.
    ...(i === list.length - 1 ? { cache_control: { type: "ephemeral" } } : {}),
  }));
  const fallback = FALLBACK_MODELS.has(args.model);
  for (let round = 0; round < MAX_ROUNDS; round += 1) {
    args.onRound?.(round);
    const res = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-api-key": args.apiKey,
        "anthropic-version": "2023-06-01",
        "anthropic-dangerous-direct-browser-access": "true",
        // If the model declines, Anthropic runs the same request on a fallback model, chosen by the reason.
        ...(fallback ? { "anthropic-beta": "server-side-fallback-2026-07-01" } : {}),
      },
      body: JSON.stringify({
        model: args.model,
        max_tokens: 16000,
        system: [{ type: "text", text: args.system ?? SYSTEM_PROMPT, cache_control: { type: "ephemeral" } }],
        tools,
        messages: history,
        output_config: { effort: claudeEffort(args.model) },
        ...(fallback ? { fallbacks: "default" } : {}),
      }),
      signal: args.signal,
    });
    if (!res.ok) throw await failure(res, "Claude");
    const body = (await res.json()) as { content?: ClaudeBlock[]; stop_reason?: string };
    const content = body.content ?? [];
    // The reply goes back whole (thinking blocks included), so nothing is rewritten before it is sent again.
    history.push({ role: "assistant", content });
    for (const b of content) if (b.type === "text" && b.text?.trim()) args.onText(b.text);
    if (body.stop_reason === "refusal") throw new AiError("Claude declined that request. Try describing the part another way.");
    const calls = content.filter((b) => b.type === "tool_use");
    if (!calls.length) {
      if (body.stop_reason === "max_tokens") throw new AiError("The answer ran too long. Ask for a smaller step.");
      return;
    }
    // One at a time, in order: a tool may take a while (laying a board out), and the next works on what it left.
    const results = [];
    for (const c of calls) {
      const out = await args.onTool(c.name ?? "", c.input ?? {});
      results.push({ type: "tool_result", tool_use_id: c.id, content: out.result, ...(out.error ? { is_error: true } : {}) });
    }
    history.push({ role: "user", content: results });
  }
  throw new AiError(`The AI took more than ${MAX_ROUNDS} rounds, so it was stopped. What it made so far is in the model.`);
}

// ── OpenAI ──────────────────────────────────────────────────────────────────

interface OpenAiToolCall {
  id: string;
  type: "function";
  function: { name: string; arguments: string };
}

async function failure(res: Response, label: string): Promise<Error> {
  let detail = "";
  try {
    const j = (await res.json()) as { error?: { message?: string } };
    detail = j.error?.message ?? "";
  } catch {
    /* no body */
  }
  return Object.assign(new Error(`${label} request failed (HTTP ${res.status})${detail ? `: ${detail}` : ""}`), { status: res.status });
}

const parseArgs = (s: string): unknown => {
  try {
    return JSON.parse(s || "{}");
  } catch {
    return null;
  }
};

async function askOpenAi(args: AskArgs): Promise<void> {
  const history = args.history as Record<string, unknown>[];
  if (!history.length) history.push({ role: "system", content: args.system ?? SYSTEM_PROMPT });
  history.push({
    role: "user",
    content: [
      ...args.pictures.map((p) => ({ type: "image_url", image_url: { url: `data:${p.mediaType};base64,${p.data}` } })),
      { type: "text", text: args.text },
    ],
  });
  const tools = (args.tools ?? TOOLS).map((t) => ({ type: "function", function: { name: t.name, description: t.description, parameters: t.input_schema } }));
  for (let round = 0; round < MAX_ROUNDS; round += 1) {
    args.onRound?.(round);
    const res = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${args.apiKey}` },
      body: JSON.stringify({ model: args.model, messages: history, tools, max_completion_tokens: 16000 }),
      signal: args.signal,
    });
    if (!res.ok) throw await failure(res, "OpenAI");
    const body = (await res.json()) as { choices?: { message?: { content?: string | null; tool_calls?: OpenAiToolCall[] }; finish_reason?: string }[] };
    const msg = body.choices?.[0]?.message;
    if (!msg) throw new AiError("ChatGPT sent an empty reply.");
    history.push({ role: "assistant", content: msg.content ?? null, ...(msg.tool_calls?.length ? { tool_calls: msg.tool_calls } : {}) });
    if (msg.content?.trim()) args.onText(msg.content);
    if (!msg.tool_calls?.length) return;
    for (const c of msg.tool_calls) {
      const input = parseArgs(c.function.arguments);
      const out = input === null ? { result: "The arguments weren't valid JSON. Send them again.", error: true } : await args.onTool(c.function.name, input);
      history.push({ role: "tool", tool_call_id: c.id, content: out.error ? `Error: ${out.result}` : out.result });
    }
  }
  throw new AiError(`The AI took more than ${MAX_ROUNDS} rounds, so it was stopped. What it made so far is in the model.`);
}

// ── Gemini ──────────────────────────────────────────────────────────────────

/** Gemini's function schemas take a subset of JSON schema: no anyOf, no additionalProperties. (pure) */
export function geminiSchema(s: unknown): unknown {
  if (Array.isArray(s)) return s.map(geminiSchema);
  if (!s || typeof s !== "object") return s;
  const o = s as Record<string, unknown>;
  if (Array.isArray(o.anyOf)) return { type: "string", description: "A number or an expression" };
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(o)) if (k !== "additionalProperties") out[k] = geminiSchema(v);
  return out;
}

interface GeminiPart {
  text?: string;
  functionCall?: { name: string; args?: unknown };
  thought?: boolean;
}

async function askGemini(args: AskArgs): Promise<void> {
  const history = args.history as { role: string; parts: unknown[] }[];
  history.push({
    role: "user",
    parts: [...args.pictures.map((p) => ({ inlineData: { mimeType: p.mediaType, data: p.data } })), { text: args.text }],
  });
  const decls = (args.tools ?? TOOLS).map((t: AiTool) => {
    const params = geminiSchema(t.input_schema) as { properties: Record<string, unknown> };
    return { name: t.name, description: t.description, ...(Object.keys(params.properties).length ? { parameters: params } : {}) };
  });
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(args.model)}:generateContent`;
  for (let round = 0; round < MAX_ROUNDS; round += 1) {
    args.onRound?.(round);
    const res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json", "x-goog-api-key": args.apiKey },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: args.system ?? SYSTEM_PROMPT }] },
        contents: history,
        tools: [{ functionDeclarations: decls }],
      }),
      signal: args.signal,
    });
    if (!res.ok) throw await failure(res, "Gemini");
    const body = (await res.json()) as { candidates?: { content?: { role?: string; parts?: GeminiPart[] } }[] };
    const content = body.candidates?.[0]?.content;
    if (!content?.parts?.length) throw new AiError("Gemini sent an empty reply.");
    history.push({ role: "model", parts: content.parts });
    for (const p of content.parts) if (p.text?.trim() && !p.thought) args.onText(p.text);
    const calls = content.parts.filter((p) => p.functionCall);
    if (!calls.length) return;
    const answers = [];
    for (const p of calls) {
      const out = await args.onTool(p.functionCall!.name, p.functionCall!.args ?? {});
      answers.push({ functionResponse: { name: p.functionCall!.name, response: out.error ? { error: out.result } : { result: out.result } } });
    }
    history.push({ role: "user", parts: answers });
  }
  throw new AiError(`The AI took more than ${MAX_ROUNDS} rounds, so it was stopped. What it made so far is in the model.`);
}
