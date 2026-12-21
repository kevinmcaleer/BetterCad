import { afterEach, describe, expect, it, vi } from "vitest";
import { ask, explainAiError, keyProblem, geminiSchema, type AskArgs } from "./providers";

const args = (over: Partial<AskArgs> = {}): AskArgs => ({
  apiKey: "k",
  model: "m",
  history: [],
  text: "a box",
  pictures: [],
  signal: new AbortController().signal,
  onText: vi.fn(),
  onTool: vi.fn(() => ({ result: "Added Box 1" })),
  ...over,
});

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("Ask AI providers", () => {
  it("runs Claude's tool calls and sends the results back until it answers", async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(json({ content: [{ type: "tool_use", id: "t1", name: "add_shape", input: { shape: "box" } }], stop_reason: "tool_use" }))
      .mockResolvedValueOnce(json({ content: [{ type: "text", text: "You have a box." }], stop_reason: "end_turn" }));
    vi.stubGlobal("fetch", fetch);
    const a = args({ model: "claude-opus-5-6", pictures: [{ mediaType: "image/png", data: "AAA", name: "p.png" }] });
    await ask("anthropic", a);
    expect(a.onTool).toHaveBeenCalledWith("add_shape", { shape: "box" });
    expect(a.onText).toHaveBeenCalledWith("You have a box.");
    const [url, init] = fetch.mock.calls[0]!;
    expect(url).toBe("https://api.anthropic.com/v1/messages");
    expect(init.headers).toMatchObject({
      "x-api-key": "k",
      "anthropic-dangerous-direct-browser-access": "true",
      "anthropic-beta": "server-side-fallback-2026-07-01",
    });
    const first = JSON.parse(init.body);
    expect(first).toMatchObject({ model: "claude-opus-5-6", fallbacks: "default", output_config: { effort: "medium" } });
    expect(first.messages[0]).toMatchObject({ role: "user", content: [{ type: "image" }, { type: "text", text: "a box" }] });
    const second = JSON.parse(fetch.mock.calls[1]![1].body);
    expect(second.messages[2].content[0]).toMatchObject({ type: "tool_result", tool_use_id: "t1", content: "Added Box 1" });
  });

  it("asks Fable to think harder than Opus and keeps the fallback", async () => {
    const fetch = vi.fn().mockResolvedValue(json({ content: [{ type: "text", text: "Done." }], stop_reason: "end_turn" }));
    vi.stubGlobal("fetch", fetch);
    await ask("anthropic", args({ model: "claude-fable-5-2" }));
    expect(JSON.parse(fetch.mock.calls[0]![1].body)).toMatchObject({ model: "claude-fable-5-2", fallbacks: "default", output_config: { effort: "high" } });
  });

  it("says when Claude declines", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(json({ content: [], stop_reason: "refusal" })));
    await expect(ask("anthropic", args())).rejects.toThrow(/declined/);
  });

  it("runs ChatGPT's tool calls", async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(
        json({ choices: [{ message: { content: null, tool_calls: [{ id: "c1", type: "function", function: { name: "get_model", arguments: "{}" } }] } }] }),
      )
      .mockResolvedValueOnce(json({ choices: [{ message: { content: "Done." } }] }));
    vi.stubGlobal("fetch", fetch);
    const a = args();
    await ask("openai", a);
    expect(a.onTool).toHaveBeenCalledWith("get_model", {});
    expect(a.onText).toHaveBeenCalledWith("Done.");
    const body = JSON.parse(fetch.mock.calls[1]![1].body);
    expect(body.messages.at(-1)).toEqual({ role: "tool", tool_call_id: "c1", content: "Added Box 1" });
  });

  it("runs Gemini's function calls", async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(json({ candidates: [{ content: { role: "model", parts: [{ functionCall: { name: "add_shape", args: { shape: "box" } } }] } }] }))
      .mockResolvedValueOnce(json({ candidates: [{ content: { role: "model", parts: [{ text: "Made it." }] } }] }));
    vi.stubGlobal("fetch", fetch);
    const a = args();
    await ask("gemini", a);
    expect(a.onTool).toHaveBeenCalledWith("add_shape", { shape: "box" });
    expect(fetch.mock.calls[0]![1].headers["x-goog-api-key"]).toBe("k");
  });

  it("spots a key that can't be this AI's", () => {
    expect(keyProblem("anthropic", " sk-ant-api03-abc ")).toBeNull();
    expect(keyProblem("anthropic", "sk-proj-abc")).toMatch(/start with sk-ant-/);
    expect(keyProblem("openai", "sk-proj-abc")).toBeNull();
    expect(keyProblem("gemini", "AIzaSyabc")).toBeNull();
    expect(keyProblem("gemini", "my password")).toMatch(/no spaces/);
  });

  it("explains a rejected key and an unreachable AI in plain words", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(json({ error: { message: "Incorrect API key" } }, 401)));
    await expect(ask("openai", args())).rejects.toThrow("ChatGPT didn't accept the key (Incorrect API key). Paste it again");
    expect(explainAiError(new TypeError("Failed to fetch"), "Gemini").message).toMatch(/Couldn't reach Gemini/);
    expect(explainAiError(Object.assign(new Error("x"), { status: 429 }), "Claude").message).toMatch(/limit/);
  });

  it("gives Gemini schemas without anyOf or additionalProperties", () => {
    const s = geminiSchema({ type: "object", additionalProperties: false, properties: { x: { anyOf: [{ type: "number" }, { type: "string" }] } } });
    expect(s).toEqual({ type: "object", properties: { x: { type: "string", description: "A number or an expression" } } });
  });
});
