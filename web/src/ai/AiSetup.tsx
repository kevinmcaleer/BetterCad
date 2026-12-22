/**
 * Ask AI's setup: which AI, which model, the person's own key, and whether it is kept with their kevsrobots account.
 * Shown in the Ask AI card and in Settings (Kev, 2026-12-19). Loaded with either; nothing here is in the shell.
 */
import { useEffect, useState, type FormEvent } from "react";
import { Button } from "@bettercad/ui";
import { PROVIDERS, keyProblem, providerInfo, type ProviderId } from "./providers";
import { forgetKey, hasKey, holdKey, readSettings, saveSettings, type AiSettings } from "./settings";
import "./askAi.css";

/** The account's saved Ask AI keys (the api's three calls). */
export interface AccountKeys {
  aiKeys: () => Promise<{ keys: Record<string, { key: string; modified: string }> }>;
  saveAiKey: (provider: string, key: string) => Promise<unknown>;
  deleteAiKey: (provider: string) => Promise<unknown>;
}

const reason = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** The providers whose key is saved to the account, false where one was just removed; empty until loaded. */
export type SavedKeys = Partial<Record<ProviderId, boolean>>;

/**
 * Signed in: loads the keys saved to the account and holds each in this tab (never on the device), unless the browser
 * has its own. Calls onLoaded once they're held.
 */
export function useSavedKeys(account: AccountKeys | null | undefined, onLoaded?: () => void): [SavedKeys, (provider: ProviderId, on: boolean) => void] {
  const [saved, setSaved] = useState<SavedKeys>({});
  useEffect(() => {
    if (!account) return;
    let live = true;
    account
      .aiKeys()
      .then(({ keys }) => {
        if (!live) return;
        const mine: SavedKeys = {};
        for (const [id, k] of Object.entries(keys)) {
          if (!PROVIDERS.some((x) => x.id === id)) continue;
          mine[id as ProviderId] = true;
          if (!hasKey(id as ProviderId)) holdKey(id as ProviderId, k.key);
        }
        setSaved(mine);
        onLoaded?.();
      })
      .catch(() => {
        /* offline or signed out: the browser's own key still works */
      });
    return () => {
      live = false;
    };
    // onLoaded is read once per load, on purpose.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [account]);
  return [saved, (provider, on) => setSaved((had) => ({ ...had, [provider]: on }))];
}

export interface AiSetupProps {
  settings: AiSettings;
  onDone: (s: AiSettings) => void;
  onCancel?: () => void;
  account?: AccountKeys | null;
  /** The providers whose key is saved to the account. */
  saved: Partial<Record<ProviderId, boolean>>;
  onSaved: (provider: ProviderId, saved: boolean) => void;
  /** Sits in a dialog (Settings) rather than the Ask AI card: no padding of its own. */
  inline?: boolean;
  /** Why the setup opened: the AI turned the key down. */
  notice?: string | null;
}

export function AiSetup({ settings, onDone, onCancel, account, saved, onSaved, inline, notice }: AiSetupProps) {
  const [provider, setProvider] = useState<ProviderId>(settings.provider);
  const info = providerInfo(provider);
  const [model, setModel] = useState(settings.provider === provider ? settings.model : info.defaultModel);
  const [key, setKey] = useState("");
  const [remember, setRemember] = useState(settings.remembered);
  const [adult, setAdult] = useState(settings.adult);
  const [problem, setProblem] = useState<string | null>(notice ?? null);
  // Signed in, the key goes to the account unless they untick it (Kev, 2026-12-19): it then works wherever they sign in.
  const [toAccount, setToAccount] = useState(() => !!account && (saved[provider] ?? true));
  const [busy, setBusy] = useState(false);
  useEffect(() => setToAccount(!!account && (saved[provider] ?? true)), [account, saved, provider]);
  const keyHere = settings.provider === provider ? !!settings.key : hasKey(provider);
  const hasAnyKey = keyHere || !!saved[provider];

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!adult) return setProblem("Tick that you're 18 or older: AI providers ask it of anyone using their API.");
    if (!key.trim() && !hasAnyKey) return setProblem(`Paste your ${info.label} key.`);
    const wrong = key.trim() ? keyProblem(provider, key) : null;
    if (wrong) return setProblem(wrong);
    try {
      saveSettings({ provider, model, key, remember, adult });
    } catch (err) {
      return setProblem(reason(err));
    }
    const now = readSettings();
    if (account && (toAccount || saved[provider])) {
      setBusy(true);
      try {
        if (toAccount && (key.trim() || now.key)) await account.saveAiKey(provider, key.trim() || now.key!);
        else if (!toAccount) await account.deleteAiKey(provider);
        onSaved(provider, toAccount);
      } catch (err) {
        setBusy(false);
        return setProblem(`Saved in this browser, but your kevsrobots account didn't take it: ${reason(err)}`);
      }
      setBusy(false);
    }
    onDone(now);
  };

  const forget = async () => {
    forgetKey(provider);
    if (account && saved[provider]) {
      try {
        await account.deleteAiKey(provider);
        onSaved(provider, false);
      } catch (err) {
        setProblem(`Removed from this browser, but not from your kevsrobots account: ${reason(err)}`);
        return;
      }
    }
    onDone(readSettings());
  };

  return (
    <form className={inline ? "bc-ai-setup bc-ai-setup-inline" : "bc-ai-setup"} onSubmit={(e) => void submit(e)} aria-label="Set up Ask AI">
      <p>
        Ask AI uses your own AI account. Your key, your questions and your model go straight from this browser to the AI you pick. BetterCad never sees them
        {account ? ", unless you choose to save the key to your kevsrobots account." : "."}
      </p>
      <label className="bc-ai-field">
        <span>AI</span>
        <select
          value={provider}
          onChange={(e) => {
            const p = e.target.value as ProviderId;
            setProvider(p);
            setModel(p === settings.provider ? settings.model : providerInfo(p).defaultModel);
            setKey("");
          }}
        >
          {PROVIDERS.map((p) => (
            <option key={p.id} value={p.id}>
              {p.label}
            </option>
          ))}
        </select>
      </label>
      <label className="bc-ai-field">
        <span>Model</span>
        <select value={model} onChange={(e) => setModel(e.target.value)}>
          {(info.models.some((m) => m.id === model) ? info.models : [{ id: model, label: model, note: undefined }, ...info.models]).map((m) => (
            <option key={m.id} value={m.id}>
              {m.note ? `${m.label} (${m.note})` : m.label}
            </option>
          ))}
        </select>
      </label>
      <label className="bc-ai-field">
        <span>Key</span>
        <input
          type="password"
          className="bc-text"
          // Not a password: keep password managers from filling it with the site's sign-in.
          name="bc-ai-key"
          autoComplete="new-password"
          data-1p-ignore=""
          data-lpignore="true"
          spellCheck={false}
          placeholder={hasAnyKey ? "Key saved. Paste a new one to change it" : info.keyHint}
          value={key}
          onChange={(e) => setKey(e.target.value)}
        />
      </label>
      <p className="bc-ai-hint">
        <a href={info.keyUrl} target="_blank" rel="noopener noreferrer">
          Get a {info.label} key
        </a>
        . Set a spending limit on it: you pay your AI provider for what you use.
      </p>
      <label className="bc-ai-check">
        <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
        <span>Remember the key on this device. Leave this off on a shared or school computer.</span>
      </label>
      {account && (
        <label className="bc-ai-check">
          <input type="checkbox" checked={toAccount} onChange={(e) => setToAccount(e.target.checked)} />
          <span>Save it to my kevsrobots account, so Ask AI works wherever I sign in. It's kept encrypted, and only you can use it.</span>
        </label>
      )}
      <label className="bc-ai-check">
        <input type="checkbox" checked={adult} onChange={(e) => setAdult(e.target.checked)} />
        <span>I'm 18 or older</span>
      </label>
      {problem && (
        <p className="bc-ai-problem" role="alert">
          {problem}
        </p>
      )}
      <div className="bc-ai-foot">
        {hasAnyKey && (
          <Button
            variant="danger"
            label="Forget key"
            title={saved[provider] ? "Remove the key from this browser and your kevsrobots account" : "Remove the key from this browser"}
            onClick={() => void forget()}
          />
        )}
        <span className="bc-grow" />
        {onCancel && <Button label="Cancel" onClick={onCancel} />}
        <Button type="submit" variant="primary" label="Save" busy={busy} />
      </div>
    </form>
  );
}
