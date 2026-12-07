/**
 * ASK AI: the card where someone describes a part and the AI builds it (Kev, 2026-12-07).
 *
 * Floats at the right of the view like the other cards. The first time, it asks which AI to use and for the person's
 * own key (bring your own key, as in Snakie): the browser talks to that AI directly. Each answer's changes are one
 * undo step, labelled with the question, and the card offers Undo this answer until something else changes the model.
 *
 * Loaded on first use: nothing here is in the shell.
 */
import { useEffect, useRef, useState, type ClipboardEvent, type FormEvent, type KeyboardEvent } from "react";
import { Button, ESC, Icon, IconButton, useEscape } from "@bettercad/ui";
import type { ModelDoc } from "@bettercad/kernel/document";
import { PROVIDERS, ask, providerInfo, type Picture, type ProviderId } from "./providers";
import { forgetKey, hasKey, holdKey, readSettings, saveSettings, type AiSettings } from "./settings";
import { describeModel, runTool } from "./tools";
import "./askAi.css";

export interface AskAiProps {
  /** The model as it is now. */
  getDoc: () => ModelDoc;
  /** Applies a change; changes with the same key in a row are one undo step. */
  apply: (fn: (d: ModelDoc) => ModelDoc, label: string, key: string) => void;
  /** Ends the answer's undo step. */
  seal: () => void;
  /** The label of the step Undo would take back now. */
  undoLabel: () => string;
  undo: () => void;
  /** Picks the bodies an answer made, and fits them in the view. */
  show: (ids: string[]) => void;
  onClose: () => void;
  /** A description to start with (Describe with AI on the new model screen). */
  start?: string;
  /** The model can't be changed (an old version, someone else's model). */
  readOnly?: boolean;
  /** Signed in: keys saved to the kevsrobots account, encrypted on BetterCad's server. */
  account?: AccountKeys | null;
}

/** The account's saved Ask AI keys (the api's three calls). */
export interface AccountKeys {
  aiKeys: () => Promise<{ keys: Record<string, { key: string; modified: string }> }>;
  saveAiKey: (provider: string, key: string) => Promise<unknown>;
  deleteAiKey: (provider: string) => Promise<unknown>;
}

const reason = (e: unknown) => (e instanceof Error ? e.message : String(e));

type Entry =
  | { kind: "you"; text: string; pictures: Picture[] }
  | { kind: "ai"; text: string }
  | { kind: "step"; text: string; error?: boolean }
  | { kind: "problem"; text: string }
  | { kind: "done"; label: string; changed: boolean };

const MAX_PICTURES = 4;
const MAX_SIDE = 1568;

/** Reads a picture file, shrunk so its longer side is at most 1568 px (larger costs more and helps no AI). */
async function readPicture(file: File): Promise<Picture> {
  const url = await new Promise<string>((ok, fail) => {
    const r = new FileReader();
    r.onload = () => ok(String(r.result));
    r.onerror = () => fail(new Error(`Couldn't read ${file.name}`));
    r.readAsDataURL(file);
  });
  const types = ["image/png", "image/jpeg", "image/webp", "image/gif"];
  let mediaType = file.type;
  let data = url.slice(url.indexOf(",") + 1);
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
    if (scale < 1 || !types.includes(file.type)) {
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(bitmap.width * scale);
      canvas.height = Math.round(bitmap.height * scale);
      canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const jpeg = canvas.toDataURL("image/jpeg", 0.85);
      mediaType = "image/jpeg";
      data = jpeg.slice(jpeg.indexOf(",") + 1);
    }
  } catch {
    if (!types.includes(file.type)) throw new Error(`${file.name} isn't a picture this page can send. Try a PNG or JPEG.`);
  }
  return { mediaType, data, name: file.name };
}

/** The first few words of a question, for the undo label. (pure) */
export function answerLabel(question: string): string {
  const words = question.trim().replace(/\s+/g, " ");
  return `Ask AI: ${words.length > 40 ? `${words.slice(0, 40).trimEnd()}…` : words || "picture"}`;
}

interface SetupProps {
  settings: AiSettings;
  onDone: (s: AiSettings) => void;
  onCancel?: () => void;
  account?: AccountKeys | null;
  /** The providers whose key is saved to the account. */
  saved: Partial<Record<ProviderId, boolean>>;
  onSaved: (provider: ProviderId, saved: boolean) => void;
}

function Setup({ settings, onDone, onCancel, account, saved, onSaved }: SetupProps) {
  const [provider, setProvider] = useState<ProviderId>(settings.provider);
  const info = providerInfo(provider);
  const [model, setModel] = useState(settings.provider === provider ? settings.model : info.defaultModel);
  const [key, setKey] = useState("");
  const [remember, setRemember] = useState(settings.remembered);
  const [adult, setAdult] = useState(settings.adult);
  const [problem, setProblem] = useState<string | null>(null);
  const [toAccount, setToAccount] = useState(!!saved[provider]);
  const [busy, setBusy] = useState(false);
  useEffect(() => setToAccount(!!saved[provider]), [saved, provider]);
  const keyHere = settings.provider === provider ? !!settings.key : hasKey(provider);
  const hasAnyKey = keyHere || !!saved[provider];

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!adult) return setProblem("Tick that you're 18 or older: AI providers ask it of anyone using their API.");
    if (!key.trim() && !hasAnyKey) return setProblem(`Paste your ${info.label} key.`);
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
    <form className="bc-ai-setup" onSubmit={(e) => void submit(e)} aria-label="Set up Ask AI">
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
          {(info.models.some((m) => m.id === model) ? info.models : [{ id: model, label: model }, ...info.models]).map((m) => (
            <option key={m.id} value={m.id}>
              {m.label}
            </option>
          ))}
        </select>
      </label>
      <label className="bc-ai-field">
        <span>Key</span>
        <input
          type="password"
          className="bc-text"
          autoComplete="off"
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

export function AskAi(p: AskAiProps) {
  const [settings, setSettings] = useState(readSettings);
  const [setup, setSetup] = useState(() => !settings.key || !settings.adult);
  const [entries, setEntries] = useState<Entry[]>([]);
  const [text, setText] = useState(p.start ?? "");
  const [pictures, setPictures] = useState<Picture[]>([]);
  const [busy, setBusy] = useState(false);
  const history = useRef<unknown[]>([]);
  const historyFor = useRef<string>(`${settings.provider}:${settings.model}`);
  const stop = useRef<AbortController | null>(null);
  const answers = useRef(0);
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const [saved, setSaved] = useState<Partial<Record<ProviderId, boolean>>>({});
  // Signed in: keys saved to the account come back on any browser, for this tab only.
  const account = p.account;
  useEffect(() => {
    if (!account) return;
    let live = true;
    account
      .aiKeys()
      .then(({ keys }) => {
        if (!live) return;
        const mine: Partial<Record<ProviderId, boolean>> = {};
        for (const [id, k] of Object.entries(keys)) {
          if (!PROVIDERS.some((x) => x.id === id)) continue;
          mine[id as ProviderId] = true;
          if (!hasKey(id as ProviderId)) holdKey(id as ProviderId, k.key);
        }
        setSaved(mine);
        const s = readSettings();
        setSettings(s);
        if (s.key && s.adult) setSetup(false);
      })
      .catch(() => {
        /* offline or signed out: the browser's own key still works */
      });
    return () => {
      live = false;
    };
  }, [account]);

  useEscape(true, () => (busy ? stop.current?.abort() : p.onClose()), ESC.panel);
  useEffect(() => {
    const list = listRef.current;
    if (list) list.scrollTop = list.scrollHeight;
  }, [entries]);
  useEffect(() => {
    if (!setup) inputRef.current?.focus();
  }, [setup]);

  const add = (e: Entry) => setEntries((list) => [...list, e]);

  const addFiles = async (files: Iterable<File>) => {
    const list = [...files].filter((f) => f.type.startsWith("image/"));
    if (!list.length) return;
    const room = MAX_PICTURES - pictures.length;
    if (room <= 0) return add({ kind: "problem", text: `You can send up to ${MAX_PICTURES} pictures with one question.` });
    try {
      const read = await Promise.all(list.slice(0, room).map(readPicture));
      setPictures((had) => [...had, ...read].slice(0, MAX_PICTURES));
    } catch (e) {
      add({ kind: "problem", text: e instanceof Error ? e.message : String(e) });
    }
  };

  const send = async () => {
    const question = text.trim();
    if ((!question && !pictures.length) || busy) return;
    if (p.readOnly) return add({ kind: "problem", text: "This model can't be changed here. Open a copy to build on it." });
    const s = readSettings();
    if (!s.key) return setSetup(true);
    // A different AI or model starts a new conversation: each keeps its history in its own form.
    if (historyFor.current !== `${s.provider}:${s.model}`) {
      history.current = [];
      historyFor.current = `${s.provider}:${s.model}`;
    }
    const sent = pictures;
    setText("");
    setPictures([]);
    add({ kind: "you", text: question, pictures: sent });
    setBusy(true);
    const controller = new AbortController();
    stop.current = controller;
    answers.current += 1;
    const key = `ai:${answers.current}`;
    const label = answerLabel(question);
    const made = new Set<string>();
    let changed = false;
    const before = p.getDoc();
    try {
      await ask(s.provider, {
        apiKey: s.key,
        model: s.model,
        history: history.current,
        text: `The model now:\n${describeModel(before)}\n\n${question || "Build the part in the picture."}`,
        pictures: sent,
        signal: controller.signal,
        onText: (t) => add({ kind: "ai", text: t.trim() }),
        onTool: (name, input) => {
          if (controller.signal.aborted) return { result: "Stopped by the person.", error: true };
          const d = p.getDoc();
          const out = runTool(d, name, input);
          if (out.doc !== d) {
            p.apply(() => out.doc, label, key);
            changed = true;
          }
          out.made?.forEach((id) => made.add(id));
          if (name !== "get_model") add({ kind: "step", text: out.note ?? out.result, error: out.error });
          return out;
        },
      });
    } catch (e) {
      add({ kind: "problem", text: e instanceof Error ? e.message : String(e) });
    } finally {
      p.seal();
      setBusy(false);
      stop.current = null;
      if (changed) {
        add({ kind: "done", label, changed });
        if (made.size) p.show([...made]);
      }
    }
  };

  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void send();
    }
  };
  const onPaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const files = [...e.clipboardData.files].filter((f) => f.type.startsWith("image/"));
    if (files.length) {
      e.preventDefault();
      void addFiles(files);
    }
  };

  const info = providerInfo(settings.provider);
  const lastDone = [...entries].reverse().find((x) => x.kind === "done") as Extract<Entry, { kind: "done" }> | undefined;
  const canUndo = !!lastDone && !busy && p.undoLabel() === lastDone.label;

  return (
    <aside className="bc-ai" aria-label="Ask AI">
      <div className="bc-ai-head">
        <Icon name="sparkle" />
        <strong className="bc-grow">Ask AI</strong>
        {!setup && <span className="bc-ai-who">{info.models.find((m) => m.id === settings.model)?.label ?? settings.model}</span>}
        {!setup && <IconButton icon="settings" title="Ask AI settings" onClick={() => setSetup(true)} />}
        <IconButton icon="close" title="Close Ask AI (Esc)" onClick={p.onClose} />
      </div>
      {setup ? (
        <Setup
          settings={settings}
          onDone={(s) => {
            setSettings(s);
            setSetup(!s.key || !s.adult);
          }}
          onCancel={settings.key && settings.adult ? () => setSetup(false) : undefined}
          account={account}
          saved={saved}
          onSaved={(id, on) => setSaved((had) => ({ ...had, [id]: on }))}
        />
      ) : (
        <>
          <div className="bc-ai-list" ref={listRef} aria-live="polite">
            {!entries.length && (
              <p className="bc-ai-empty">
                Describe a part and the AI builds it as steps you can edit, such as "a 60 × 40 mm plate, 4 mm thick, with an M3 hole in each corner". You can
                add a photo or a sketch too.
              </p>
            )}
            {entries.map((e, i) =>
              e.kind === "you" ? (
                <div key={i} className="bc-ai-you">
                  {e.pictures.map((pic, j) => (
                    <img key={j} src={`data:${pic.mediaType};base64,${pic.data}`} alt={pic.name} />
                  ))}
                  {e.text && <p>{e.text}</p>}
                </div>
              ) : e.kind === "ai" ? (
                <p key={i} className="bc-ai-said">
                  {e.text}
                </p>
              ) : e.kind === "step" ? (
                <p key={i} className={e.error ? "bc-ai-step bc-ai-step-error" : "bc-ai-step"}>
                  <Icon name={e.error ? "warning" : "check"} size={14} />
                  <span>{e.text}</span>
                </p>
              ) : e.kind === "problem" ? (
                <p key={i} className="bc-ai-problem" role="alert">
                  {e.text}
                </p>
              ) : e === lastDone && canUndo ? (
                <div key={i} className="bc-ai-foot">
                  <Button
                    icon="undo"
                    label="Undo this answer"
                    onClick={() => {
                      if (p.undoLabel() === e.label) p.undo();
                      setEntries((list) => list.filter((x) => x !== e));
                    }}
                  />
                </div>
              ) : null,
            )}
            {busy && <p className="bc-ai-busy">Building…</p>}
          </div>
          {pictures.length > 0 && (
            <div className="bc-ai-pictures">
              {pictures.map((pic, i) => (
                <span key={i} className="bc-ai-thumb">
                  <img src={`data:${pic.mediaType};base64,${pic.data}`} alt={pic.name} />
                  <IconButton icon="close" title={`Remove ${pic.name}`} onClick={() => setPictures((list) => list.filter((_, j) => j !== i))} />
                </span>
              ))}
            </div>
          )}
          <div className="bc-ai-ask">
            <textarea
              ref={inputRef}
              className="bc-text"
              rows={3}
              aria-label="Describe what to build or change"
              placeholder="Describe a part, or what to change"
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={onKey}
              onPaste={onPaste}
            />
            <div className="bc-ai-foot">
              <input
                ref={fileRef}
                type="file"
                accept="image/png,image/jpeg,image/webp,image/gif"
                multiple
                hidden
                onChange={(e) => {
                  if (e.target.files) void addFiles(e.target.files);
                  e.target.value = "";
                }}
              />
              <Button
                icon="image"
                label="Add picture"
                title="Add a photo or sketch"
                disabled={busy || pictures.length >= MAX_PICTURES}
                onClick={() => fileRef.current?.click()}
              />
              <span className="bc-grow" />
              {busy ? (
                <Button icon="stop" label="Stop" onClick={() => stop.current?.abort()} />
              ) : (
                <Button
                  variant="primary"
                  icon="sparkle"
                  label="Build"
                  title="Build (Enter)"
                  onClick={() => (text.trim() || pictures.length ? void send() : inputRef.current?.focus())}
                />
              )}
            </div>
          </div>
        </>
      )}
    </aside>
  );
}

export default AskAi;
