import { describe, expect, it } from "vitest";
import { API_KEY, forgetKey, readSettings, saveSettings } from "./settings";

const mem = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k), m };
};

describe("Ask AI settings", () => {
  it("starts with Claude and no key", () => {
    const s = { session: mem(), local: mem() };
    expect(readSettings(s)).toMatchObject({ provider: "anthropic", model: "claude-opus-5-6", key: null, adult: false });
  });

  it("moves a saved older Claude model to its newer one", () => {
    const s = { session: mem(), local: mem() };
    s.local.setItem("bettercad.ai.model.anthropic", "claude-opus-5-5");
    expect(readSettings(s).model).toBe("claude-opus-5-6");
    s.local.setItem("bettercad.ai.model.anthropic", "claude-sonnet-5-5");
    expect(readSettings(s).model).toBe("claude-sonnet-5-6");
    s.local.setItem("bettercad.ai.model.anthropic", "claude-fable-5-2");
    expect(readSettings(s).model).toBe("claude-fable-5-2");
    s.local.setItem("bettercad.ai.model.anthropic", "claude-unknown");
    expect(readSettings(s).model).toBe("claude-opus-5-6");
  });

  it("keeps the key in this tab unless remembered", () => {
    const s = { session: mem(), local: mem() };
    saveSettings({ provider: "openai", model: "gpt-6.2-sol", key: " sk-1 ", remember: false, adult: true }, s);
    expect(s.session.m.get(API_KEY("openai"))).toBe("sk-1");
    expect(s.local.m.has(API_KEY("openai"))).toBe(false);
    expect(readSettings(s)).toMatchObject({ provider: "openai", key: "sk-1", remembered: false, adult: true });
    // Saving again without a key keeps it, and Remember moves it to the device.
    saveSettings({ provider: "openai", model: "gpt-6.2-sol", remember: true, adult: true }, s);
    expect(s.local.m.get(API_KEY("openai"))).toBe("sk-1");
    expect(s.session.m.has(API_KEY("openai"))).toBe(false);
    forgetKey("openai", s);
    expect(readSettings(s).key).toBeNull();
  });
});
