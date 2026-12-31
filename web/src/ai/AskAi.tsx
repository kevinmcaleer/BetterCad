/**
 * ASK AI: the card where someone describes a part and the AI builds it (Kev, 2026-12-07).
 *
 * Floats at the right of the view like the other cards. The first time, it asks which AI to use and for the person's
 * own key (bring your own key, as in Snakie): the browser talks to that AI directly. Each answer's changes are one
 * undo step, labelled with the question, and the card offers Undo this answer until something else changes the model.
 *
 * Loaded on first use: nothing here is in the shell.
 */
import type { ElectronicsDesign } from "@bettercad/electronics";
import type { LaidOut } from "./electronicsTools";
import { useEffect, useRef, useState, type ClipboardEvent, type KeyboardEvent } from "react";
import { Button, ESC, Icon, IconButton, useEscape } from "@bettercad/ui";
import type { ModelDoc } from "@bettercad/kernel/document";
import { AiError, ask, keyProblem, providerInfo, type Picture } from "./providers";
import { readSettings } from "./settings";
import { guestAnswer, keepGuestAnswer } from "./guest";
import { AiSetup, useSavedKeys, type AccountKeys } from "./AiSetup";
import { describeModel, runTool, type AiCard, type SketchSolver } from "./tools";
import { AiCardView } from "./AiCards";
import { loadSolver } from "../sketch/solver";
import { Reply } from "./Reply";
import "./askAi.css";

export type { AccountKeys } from "./AiSetup";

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
  /** Closes the card. While it's building, Editor hides it instead, so the build carries on. */
  onClose: () => void;
  /** The card is put away while it builds: a small "building" card with Show and Stop takes its place. */
  hidden?: boolean;
  /** Brings the card back. */
  onShow?: () => void;
  /** Building started or stopped. */
  onBusy?: (busy: boolean) => void;
  /** Says something in the status line (the build finished while the card was away). */
  say?: (text: string) => void;
  /** A description to start with (Describe with AI on the new model screen). */
  start?: string;
  /**
   * Another front door on the same app, by its name ("Jigsaw", #1096): the first time it would use a key saved for
   * BetterCad it asks, and remembers a yes on this device.
   */
  guest?: string | undefined;
  /** The model can't be changed (an old version, someone else's model). */
  readOnly?: boolean;
  /** Signed in: keys saved to the kevsrobots account, encrypted on BetterCad's server. */
  account?: AccountKeys | null;
  /** Where the person is working: in Electronics the AI places and joins circuit blocks instead of building a part (#946). */
  workspace?: "model" | "electronics";
  /**
   * Shows the schematic, the board or the 3D model. A circuit board is built in that order (Kev, 2026-12-21): the
   * schematic while blocks are placed and joined, the board while it is laid out, then the 3D model made from each
   * part's own body.
   */
  onView?: (view: "schematic" | "pcb" | null) => void;
}

type Entry =
  | { kind: "you"; text: string; pictures: Picture[] }
  | { kind: "ai"; text: string }
  | { kind: "step"; text: string; error?: boolean }
  | { kind: "problem"; text: string }
  | { kind: "done"; label: string; changed: boolean }
  | { kind: "plan"; steps: string[]; done: number[] }
  | { kind: "card"; card: AiCard };

/** Where a plan has got to: how many steps are ticked and which one is next (from 1), or null when all are. (pure) */
export function planProgress(plan: { steps: string[]; done: number[] }): { done: number; next: number | null } {
  const done = plan.steps.filter((_, i) => plan.done.includes(i + 1)).length;
  const at = plan.steps.findIndex((_, i) => !plan.done.includes(i + 1));
  return { done, next: at < 0 ? null : at + 1 };
}

/** "12 s", "1 min 5 s". (pure) */
export function waited(ms: number): string {
  const sec = Math.max(0, Math.floor(ms / 1000));
  return sec < 60 ? `${sec} s` : `${Math.floor(sec / 60)} min ${sec % 60} s`;
}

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

/** Words that ask for a printed part to hold a board, not the board itself. */
const HOLDER = /\b(case|enclosure|housing|mount|holder|bracket|stand|lid|cover|box|tray|shell|clip)(e?s)?\b/i;
const BOARD = /\b(pcbs?|printed circuit|circuit ?boards?|schematics?|circuits?|perf ?boards?|strip ?boards?|hats?|shields?)\b/i;

/**
 * True when a question asks for a circuit or a circuit board to be designed, so it is built in Electronics from its
 * schematic, whichever workspace it was asked in. A case or mount for a board is a printed part, so it stays. (pure)
 */
export function wantsBoard(question: string): boolean {
  return BOARD.test(question) && !HOLDER.test(question);
}

/** The first few words of a question, for the undo label. (pure) */
export function answerLabel(question: string): string {
  const words = question.trim().replace(/\s+/g, " ");
  return `Ask AI: ${words.length > 40 ? `${words.slice(0, 40).trimEnd()}…` : words || "picture"}`;
}

/** Lay it out, in the router's worker (#961). Null when it could not run or the person stopped the answer. */
async function layOutInWorker(design: ElectronicsDesign, signal: AbortSignal): Promise<LaidOut | null> {
  const { startRouting } = await import("../electronics/autorouteJob");
  return new Promise((resolve) => {
    const job = startRouting(design, {}, { progress: () => {}, done: (laid) => resolve(laid ?? null), fail: () => resolve(null) }, undefined, true);
    signal.addEventListener("abort", () => {
      job.stop();
      resolve(null);
    });
  });
}

export function AskAi(p: AskAiProps) {
  const [settings, setSettings] = useState(readSettings);
  const [setup, setSetup] = useState(() => !settings.key || !settings.adult);
  // A key set up here, in the guest app, is one you chose for it; one found waiting is BetterCad's, so ask first.
  const [okHere, setOkHere] = useState(() => !p.guest || setup || guestAnswer(p.guest) === "yes");
  const [refused, setRefused] = useState(() => !!p.guest && guestAnswer(p.guest) === "no");
  const allowHere = () => {
    if (p.guest) keepGuestAnswer(p.guest, "yes");
    setOkHere(true);
  };
  const refuseHere = () => {
    if (p.guest) keepGuestAnswer(p.guest, "no");
    setRefused(true);
    p.onClose();
  };
  const [notice, setNotice] = useState<string | null>(null);
  const [entries, setEntries] = useState<Entry[]>([]);
  const [text, setText] = useState(p.start ?? "");
  // Describe it with AI again, with the card already open: the new description goes in the box.
  useEffect(() => {
    if (p.start) setText(p.start);
  }, [p.start]);
  const [pictures, setPictures] = useState<Picture[]>([]);
  const [busy, setBusy] = useState(false);
  const history = useRef<unknown[]>([]);
  const historyFor = useRef<string>(`${settings.provider}:${settings.model}`);
  const stop = useRef<AbortController | null>(null);
  const answers = useRef(0);
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  // Signed in: keys saved to the account come back on any browser, for this tab only.
  const account = p.account;
  const [saved, onSaved] = useSavedKeys(account, () => {
    const s = readSettings();
    setSettings(s);
    if (s.key && s.adult) setSetup(false);
  });

  useEscape(!p.hidden, () => (busy ? stop.current?.abort() : p.onClose()), ESC.panel);
  const { onBusy } = p;
  useEffect(() => onBusy?.(busy), [busy, onBusy]);
  // Finished while put away: say so, since nothing on screen shows it.
  const hiddenRef = useRef(p.hidden);
  hiddenRef.current = p.hidden;
  useEffect(() => {
    const list = listRef.current;
    if (list) list.scrollTop = list.scrollHeight;
  }, [entries]);
  useEffect(() => {
    if (!setup) inputRef.current?.focus();
  }, [setup]);
  // The Ask AI button opens the chat (Kev, 2026-12-21). Closing only puts the card away, so settings left open, or a
  // key set in Settings meanwhile, would otherwise greet you with the setup. It stays only when the key needs fixing.
  const noticeRef = useRef(notice);
  noticeRef.current = notice;
  useEffect(() => {
    if (p.hidden) return;
    const s = readSettings();
    setSettings(s);
    if (s.key && s.adult && !noticeRef.current && !keyProblem(s.provider, s.key)) setSetup(false);
  }, [p.hidden]);

  const add = (e: Entry) => setEntries((list) => [...list, e]);
  /** Shows a new plan, or ticks steps off this answer's plan, in place. */
  const showPlan = (plan: { steps?: string[]; done?: number[] }) =>
    setEntries((list) => {
      const at = list.length - 1 - [...list].reverse().findIndex((x) => x.kind === "you");
      const mine = list.findIndex((x, i) => i > at && x.kind === "plan");
      const had = mine >= 0 ? (list[mine] as Extract<Entry, { kind: "plan" }>) : null;
      if (plan.steps?.length) {
        const next: Entry = { kind: "plan", steps: plan.steps, done: plan.done ?? [] };
        return had ? list.map((x, i) => (i === mine ? next : x)) : [...list, next];
      }
      if (!had) return list;
      const done = [...new Set([...had.done, ...(plan.done ?? [])])];
      return list.map((x, i) => (i === mine ? { ...had, done } : x));
    });
  // While it builds: when the wait for the AI's reply began, and a clock that ticks each second.
  const [waitFrom, setWaitFrom] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!busy) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [busy]);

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
    const apiKey = s.key;
    const wrong = keyProblem(s.provider, s.key);
    if (wrong) {
      setNotice(`The saved key won't work. ${wrong}`);
      return setSetup(true);
    }
    // A different AI or model starts a new conversation: each keeps its history in its own form.
    // So does the other workspace, which has tools and instructions of its own.
    const talkFor = (circuit: boolean) => `${s.provider}:${s.model}${circuit ? ":electronics" : ""}`;
    const fresh = (circuit: boolean) => {
      if (historyFor.current === talkFor(circuit)) return;
      history.current = [];
      historyFor.current = talkFor(circuit);
    };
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
    let laidOut = false;

    /** One conversation with the AI, with the model's tools or the circuit's. True when it handed over to Electronics. */
    const talk = async (circuit: boolean): Promise<boolean> => {
      fresh(circuit);
      // Stopped by the person, or by the hand-over to Electronics.
      const round = new AbortController();
      const onStop = () => round.abort();
      controller.signal.addEventListener("abort", onStop);
      let handedOver = false;
      try {
        // The sketch solver, so the sketches the AI draws solve as the Sketch tool's do. Without it they still build.
        const solver: SketchSolver | undefined = circuit ? undefined : await loadSolver().catch(() => undefined);
        // The circuit tools and the parts library load only when Ask AI is used in Electronics.
        const board = circuit ? await import("./electronicsTools") : null;
        const pack = circuit ? await import("../electronics/starter").then((m) => m.loadStarter()).catch(() => null) : null;
        const start = p.getDoc();
        await ask(s.provider, {
          ...(board ? { tools: board.ELECTRONICS_TOOLS, system: board.ELECTRONICS_PROMPT } : {}),
          apiKey,
          model: s.model,
          history: history.current,
          text: board
            ? `The schematic now:\n${board.describeCircuit(start)}\n\n${question || "Build the circuit in the picture."}`
            : `The model now:\n${describeModel(start)}\n\n${question || "Build the part in the picture."}`,
          pictures: sent,
          signal: round.signal,
          onText: (t) => add({ kind: "ai", text: t.trim() }),
          onRound: () => {
            setWaitFrom(Date.now());
            setNow(Date.now());
          },
          onTool: async (name, input) => {
            if (round.signal.aborted) return { result: "Stopped by the person.", error: true };
            const d = p.getDoc();
            // Laying a board out runs in the router's worker and takes a while (#961).
            const laying = !!board && name === "lay_out_board";
            if (laying) add({ kind: "step", text: "Laying the board out. This can take half a minute." });
            // A second opinion is a fresh conversation with the same AI, which sees only the circuit and the request.
            const reading = !!board && name === "second_opinion";
            if (reading) add({ kind: "step", text: "Asking a second reader, who sees only the circuit, what it does." });
            const out = laying
              ? await board.layOutTool(d, (design) => layOutInWorker(design, controller.signal))
              : reading
                ? await board.secondOpinionTool(d, (system, text, tools, onTool) =>
                    ask(s.provider, {
                      apiKey,
                      model: s.model,
                      history: [],
                      text,
                      pictures: [],
                      signal: round.signal,
                      system,
                      tools,
                      onText: () => undefined,
                      onTool,
                    }),
                  )
                : board
                  ? board.runElectronicsTool(d, name, input, pack)
                  : runTool(d, name, input, solver);
            if (out.doc !== d) {
              p.apply(() => out.doc, label, key);
              changed = true;
            }
            out.made?.forEach((id) => made.add(id));
            // The board, once the schematic is on it; the 3D model once it is laid out.
            if (board && !out.error && name === "push_to_board") p.onView?.("pcb");
            if (board && !out.error && name === "lay_out_board") laidOut = true;
            if (out.plan) showPlan(out.plan);
            else if (out.card) add({ kind: "card", card: out.card });
            else if (name !== "get_model" && name !== "get_circuit") add({ kind: "step", text: out.note ?? out.result, error: out.error });
            // A circuit board asked for in Model: stop here and ask again in Electronics, from the schematic.
            if (!board && "electronics" in out && out.electronics) {
              handedOver = true;
              round.abort();
            }
            return out;
          },
        });
      } catch (e) {
        if (!handedOver) throw e;
      } finally {
        controller.signal.removeEventListener("abort", onStop);
      }
      return handedOver;
    };

    try {
      // A circuit board starts from its schematic. Asked for in Model, it goes straight to Electronics; failing that, the
      // AI can hand it over itself (open_electronics).
      const toBoard = p.workspace !== "electronics" && wantsBoard(question);
      if (toBoard) {
        add({ kind: "step", text: "A circuit board starts from its schematic, so this opens Electronics." });
        p.onView?.("schematic");
      }
      if ((await talk(toBoard || p.workspace === "electronics")) && !controller.signal.aborted) {
        // This conversation stopped part way, so the Model one starts afresh next time.
        history.current = [];
        historyFor.current = "";
        p.onView?.("schematic");
        await talk(true);
      }
      // Laid out: the board in 3D, each part as its own body.
      if (laidOut && !controller.signal.aborted) {
        p.onView?.(null);
        p.show([]);
      }
    } catch (e) {
      add({ kind: "problem", text: e instanceof Error ? e.message : String(e) });
      // A turned-down key: open the setup so it can be pasted again.
      if (e instanceof AiError && e.key) {
        setNotice(e.message);
        setSetup(true);
      }
    } finally {
      p.seal();
      setBusy(false);
      setWaitFrom(null);
      if (hiddenRef.current) p.say?.(controller.signal.aborted ? "Ask AI stopped." : "Ask AI finished. Press Ask AI to see what it did.");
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
  // What it's doing now, for the line under the conversation and the card shown while it's put away.
  const lastYou = entries.length - 1 - [...entries].reverse().findIndex((x) => x.kind === "you");
  const plan = busy ? (entries.find((x, i) => i > lastYou && x.kind === "plan") as Extract<Entry, { kind: "plan" }> | undefined) : undefined;
  const progress = plan ? planProgress(plan) : null;
  const stepNow = plan && progress?.next ? `Step ${progress.next} of ${plan.steps.length}: ${plan.steps[progress.next - 1]}` : null;
  const thinking = waitFrom !== null ? `Thinking… ${waited(now - waitFrom)}` : "Building…";
  const canUndo = !!lastDone && !busy && p.undoLabel() === lastDone.label;

  if (p.hidden) {
    if (!busy) return null;
    return (
      <div className="bc-ai-working" role="status" aria-label="Ask AI is building">
        <Icon name="sparkle" className="bc-ai-pulse" />
        <span>{stepNow ? `Ask AI: step ${progress!.next} of ${plan!.steps.length}` : "Ask AI is building…"}</span>
        <Button size="dense" label="Show" title="Show Ask AI" onClick={p.onShow} />
        <Button
          size="dense"
          icon="stop"
          label="Stop"
          title="Stop building. Steps already made stay, and Undo takes them back"
          onClick={() => stop.current?.abort()}
        />
      </div>
    );
  }

  return (
    <aside className="bc-ai" aria-label="Ask AI">
      <div className="bc-ai-head">
        <Icon name="sparkle" />
        <strong className="bc-grow">Ask AI</strong>
        {!setup && <span className="bc-ai-who">{info.models.find((m) => m.id === settings.model)?.label ?? settings.model}</span>}
        {!setup && entries.length > 0 && (
          <IconButton
            icon="plus"
            title="New conversation: the AI forgets this one, and the model keeps what it built"
            disabled={busy}
            onClick={() => {
              setEntries([]);
              history.current = [];
            }}
          />
        )}
        {!setup && <IconButton icon="settings" title="Ask AI settings" onClick={() => setSetup(true)} />}
        <IconButton icon="close" title={busy ? "Put Ask AI away: it keeps building" : "Close Ask AI (Esc)"} onClick={p.onClose} />
      </div>
      {setup ? (
        <AiSetup
          settings={settings}
          notice={notice}
          onDone={(s) => {
            setSettings(s);
            setNotice(null);
            setSetup(!s.key || !s.adult);
            if (s.key && s.adult) allowHere();
          }}
          onCancel={
            settings.key && settings.adult
              ? () => {
                  setNotice(null);
                  setSetup(false);
                }
              : undefined
          }
          account={account}
          saved={saved}
          onSaved={onSaved}
        />
      ) : !okHere ? (
        <div className="bc-ai-setup" role="group" aria-label={`Use your saved AI key in ${p.guest}`}>
          <p className="bc-ai-hint">
            {refused
              ? `You chose not to use your saved AI key in ${p.guest}. You can change that here, or in Settings.`
              : `You saved an AI key for BetterCad. ${p.guest} can use the same key: your questions and your board go straight from this browser to the AI you picked, and you pay your AI provider for what you use.`}
          </p>
          <div className="bc-ai-foot">
            <Button variant="primary" label="Use my saved key" onClick={allowHere} />
            {!refused && <Button label={`Never in ${p.guest}`} title="Remember this on this device. Settings can change it." onClick={refuseHere} />}
            <Button label={refused ? "Close" : "Not now"} onClick={p.onClose} />
          </div>
        </div>
      ) : (
        <>
          <div className="bc-ai-list" ref={listRef} aria-live="polite">
            {!entries.length && (
              <p className="bc-ai-empty">
                {p.workspace === "electronics"
                  ? 'Describe a circuit and the AI builds it from blocks and joins them, such as "a two-motor robot with a Pico and a LiPo battery". Then run the rules check, and push it to a board.'
                  : 'Describe a part and the AI builds it as steps you can edit, such as "a 60 × 40 mm plate, 4 mm thick, with an M3 hole in each corner". You can add a photo or a sketch too.'}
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
                <Reply key={i} text={e.text} />
              ) : e.kind === "step" ? (
                <p key={i} className={e.error ? "bc-ai-step bc-ai-step-error" : "bc-ai-step"}>
                  <Icon name={e.error ? "warning" : "check"} size={14} />
                  <span>{e.text}</span>
                </p>
              ) : e.kind === "plan" ? (
                <div key={i} className="bc-ai-plan">
                  <p className="bc-ai-plan-head">
                    Plan, {planProgress(e).done} of {e.steps.length} done
                  </p>
                  <ol aria-label="Plan">
                    {e.steps.map((step, j) => {
                      const ticked = e.done.includes(j + 1);
                      const current = busy && e === plan && progress?.next === j + 1;
                      return (
                        <li key={j} className={ticked ? "bc-ai-plan-done" : current ? "bc-ai-plan-now" : undefined} aria-current={current ? "step" : undefined}>
                          <Icon name={ticked ? "check" : current ? "sparkle" : "radioOff"} size={14} />
                          <span>{step}</span>
                        </li>
                      );
                    })}
                  </ol>
                </div>
              ) : e.kind === "card" ? (
                <AiCardView key={i} card={e.card} />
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
            {busy && (
              <p className="bc-ai-busy" role="status">
                <Icon name="sparkle" size={14} className="bc-ai-pulse" />
                <span>{stepNow ? `${stepNow}. ${thinking}` : thinking}</span>
              </p>
            )}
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
              placeholder={p.workspace === "electronics" ? "Describe a circuit, or what to change" : "Describe a part, or what to change"}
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
