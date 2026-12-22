/**
 * Ask AI's settings on this device: which provider and model, and the person's own key.
 *
 * The key stays in this tab (sessionStorage) unless they tick "Remember on this device" (localStorage); the setup warns
 * about shared computers. Either way the page can read it, which is why the setup suggests a key with a spending limit.
 * Nothing here is sent to BetterCad's server or saved in a model.
 */
import { PROVIDERS, providerInfo, type ProviderId } from "./providers";

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;

const PROVIDER_KEY = "bettercad.ai.provider";
const MODEL_KEY = (p: ProviderId) => `bettercad.ai.model.${p}`;
export const API_KEY = (p: ProviderId) => `bettercad.ai.key.${p}`;
/** "I'm 18 or older", said once on this device. AI providers' terms ask it of anyone using their API. */
export const ADULT_KEY = "bettercad.ai.adult";

export interface AiSettings {
  provider: ProviderId;
  model: string;
  /** The key, if one is set for this provider. */
  key: string | null;
  /** The key is kept on this device, not just this tab. */
  remembered: boolean;
  adult: boolean;
}

const safe = (fn: () => string | null): string | null => {
  try {
    return fn();
  } catch {
    return null;
  }
};

function stores(): { session: Store | null; local: Store | null } {
  return {
    session: typeof sessionStorage === "undefined" ? null : sessionStorage,
    local: typeof localStorage === "undefined" ? null : localStorage,
  };
}

export function readSettings(s = stores()): AiSettings {
  const savedProvider = safe(() => s.local?.getItem(PROVIDER_KEY) ?? null);
  const provider = (PROVIDERS.some((p) => p.id === savedProvider) ? savedProvider : "anthropic") as ProviderId;
  const info = providerInfo(provider);
  const saved = safe(() => s.local?.getItem(MODEL_KEY(provider)) ?? null);
  // A model the list no longer offers moves to its newer one, so an old choice doesn't pin an old model.
  const model = !saved ? info.defaultModel : info.models.some((m) => m.id === saved) ? saved : (info.replaced?.[saved] ?? info.defaultModel);
  const local = safe(() => s.local?.getItem(API_KEY(provider))?.trim() || null);
  const session = safe(() => s.session?.getItem(API_KEY(provider))?.trim() || null);
  return {
    provider,
    model,
    key: session ?? local,
    remembered: !!local,
    adult: safe(() => s.local?.getItem(ADULT_KEY) ?? null) === "1",
  };
}

/** Saves the setup. An empty key leaves the saved one as it is (so changing only the model keeps it). */
export function saveSettings(next: { provider: ProviderId; model: string; key?: string; remember: boolean; adult: boolean }, s = stores()): void {
  const put = (st: Store | null, k: string, v: string | null) => {
    try {
      if (v === null) st?.removeItem(k);
      else st?.setItem(k, v);
    } catch {
      throw new Error("This browser won't store the settings (a private window?).");
    }
  };
  put(s.local, PROVIDER_KEY, next.provider);
  put(s.local, MODEL_KEY(next.provider), next.model);
  if (next.adult) put(s.local, ADULT_KEY, "1");
  const key = next.key?.trim();
  const had = readSettings(s).key;
  const value = key || had;
  put(s.session, API_KEY(next.provider), null);
  put(s.local, API_KEY(next.provider), null);
  if (value) put(next.remember ? s.local : s.session, API_KEY(next.provider), value);
}

/** Uses a key for this tab only: one loaded from the person's account after they sign in. */
export function holdKey(provider: ProviderId, key: string, s = stores()): void {
  try {
    s.session?.setItem(API_KEY(provider), key.trim());
  } catch {
    /* a private window: they can paste it again */
  }
}

/** Is there a key for this provider in this tab or on this device? */
export function hasKey(provider: ProviderId, s = stores()): boolean {
  return !!(safe(() => s.session?.getItem(API_KEY(provider)) ?? null) || safe(() => s.local?.getItem(API_KEY(provider)) ?? null));
}

/** Forgets the key for a provider, on this tab and this device. */
export function forgetKey(provider: ProviderId, s = stores()): void {
  for (const st of [s.session, s.local]) {
    try {
      st?.removeItem(API_KEY(provider));
    } catch {
      /* nothing kept */
    }
  }
}
