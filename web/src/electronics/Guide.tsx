import { useEffect, useRef, useState } from "react";
import { addMountingHoles, boardSize, emptyDesign, pushToBoard, type ElectronicsDesign } from "@bettercad/electronics";
import { addFanOutRules } from "@bettercad/electronics/pcb/partRules";
import { plainBoard, setBoardBox, type BoardBox } from "@bettercad/electronics/pcb/resize";
import { applyPreset } from "@bettercad/electronics/pcb/rules";
import { Button, ESC, FeatureCheck, FeaturePanel, FeatureRow, PanelNote, cx, useEscape } from "@bettercad/ui";
import { GUIDE_STEPS, eactions, type EEdit } from "./actions";
import {
  BRAINS,
  BRAIN_PINS,
  KINDS,
  POWERS,
  STARTERS,
  asAnswers,
  blocker,
  buildCircuit,
  cautions,
  kindOf,
  pinsFor,
  planOf,
  tidy,
  type Answers,
  type Kind,
  type Want,
} from "./recipe";
import { loadStarter } from "./starter";
import { eui, type EView, type Guide } from "./ui";
import { useEui } from "./useEui";

/** The card each of the later steps opens: the ones that already do the job. */
const STEP_CARD = [null, null, null, "autoroute", "checks", "order"] as const;

const HINTS = [
  "Answer the questions, then pick your circuits.",
  "These are the circuits on your schematic, already joined.",
  "Pick a size, or drag an edge of the board.",
  "Press Lay it out. It pours ground, routes every track and joins the pours.",
  "Fix what the check finds. Most lines have a button that does it.",
  "Save the files, then upload them on PCBWay's order page.",
];

/** A credit card: a handy size for a small robot. */
const CARD = { w: 86, h: 54 };

const mm = (n: number) => `${Math.round(n * 10) / 10}`;

/**
 * Build a board (#944): six steps from a few questions to files you can order. The first three have cards of their
 * own; laying out, checking and ordering use the cards those jobs already have, with a line here on what to do.
 */
export default function GuidePath({ design, edit, go }: { design: ElectronicsDesign; edit: EEdit; go: (to: EView | null) => void }) {
  const ui = useEui();
  const g = ui.guide!;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [left, setLeft] = useState<string[]>([]);
  const [found, setFound] = useState<string | null>(null);
  const answers = asAnswers(g.answers);
  const set = (patch: Partial<Guide>) => eui.set({ guide: { ...eui.get().guide!, ...patch } });
  const leave = () => eui.set({ guide: null });
  const mine = design.parts.length > 0 && !g.built;
  const own = g.step < 3 && !ui.card;
  useEscape(own, leave, ESC.panel);

  /** A step can be opened once the design has what it works on. */
  const can = (step: number) => (step < 1 ? true : step < 2 ? design.parts.length > 0 : !!design.board);
  const toStep = (step: number) => {
    if (!can(step)) return;
    go(step > 1 ? "pcb" : "schematic");
    eui.set({ guide: { ...eui.get().guide!, step }, card: STEP_CARD[step] ?? null });
  };

  // The rules check's word on the circuit, for the second step.
  useEffect(() => {
    if (g.step !== 1) return;
    let on = true;
    void import("@bettercad/electronics/erc").then((m) => on && setFound(m.tallyText(m.tally(m.check(design)))));
    return () => {
      on = false;
    };
  }, [design, g.step]);

  const answer = (patch: Partial<Answers>) => set({ answers: { ...answers, ...patch } });
  const list = (parts: Want[]) => answer({ parts: tidy(parts) });
  const stuck = blocker(answers);
  const pins = pinsFor(answers);
  const brainName = BRAINS.find(([id]) => id === answers.brain)![1];
  const toAdd = KINDS.filter((k) => !answers.parts.some((w) => w.kind === k.kind));

  const build = () => {
    setBusy(true);
    setError("");
    loadStarter()
      .then((pack) => {
        const built = buildCircuit(design.parts.length ? emptyDesign() : design, answers, pack);
        edit(() => built.design, "Build a circuit");
        setLeft(built.left);
        eui.set({ guide: { ...eui.get().guide!, answers, built: true, step: 1 }, card: null, selected: [], net: null, spot: null });
        // Once the circuit is drawn, bring it all into view.
        setTimeout(() => eactions.current?.fit(), 50);
      })
      .catch(() => setError("The parts library did not load. Check your connection and try again."))
      .finally(() => setBusy(false));
  };

  const makeBoard = () => {
    if (!design.board)
      edit(
        // The same as Push to PCB on a new board, with PCBWay's rules since that is where the last step sends it.
        (d) => applyPreset(addFanOutRules(addMountingHoles(pushToBoard(d).design)), "pcbway-2layer"),
        "Push to PCB",
      );
    go("pcb");
    eui.set({ guide: { ...eui.get().guide!, step: 2 }, card: null });
    setTimeout(() => eactions.current?.fit(), 50);
  };

  // The board as Push made it, to go back to after trying another size.
  const fit = useRef<BoardBox | null>(null);
  const box = design.board ? plainBoard(design.board) : null;
  if (g.step === 2 && box && !fit.current) fit.current = box;
  const size = design.board ? boardSize(design.board) : null;
  const isCard = !!size && Math.abs(size.w - CARD.w) < 0.05 && Math.abs(size.h - CARD.h) < 0.05;
  const roomy = !!fit.current && fit.current.w <= CARD.w && fit.current.h <= CARD.h;
  const holes = design.board?.holes.length ?? 0;
  /** Sets the board's size about its middle, and moves its screw holes to the new corners. */
  const resize = (to: BoardBox) =>
    edit((d) => {
      const had = !!d.board?.holes.length;
      const next = setBoardBox(had && d.board ? { ...d, board: { ...d.board, holes: [] } } : d, to);
      return had ? addMountingHoles(next) : next;
    }, "Resize the board");
  const sizeTo = (which: string) => {
    const from = fit.current;
    if (!from) return;
    if (which === "fit") resize(from);
    else resize({ ...from, x: from.x + (from.w - CARD.w) / 2, y: from.y + (from.h - CARD.h) / 2, ...CARD });
    setTimeout(() => eactions.current?.fit(), 50);
  };

  const plan = g.answers ? planOf(g.answers) : [];

  return (
    <>
      <nav className="bc-ec-guide" aria-label="Build a board">
        <ol className="bc-ec-guide-steps">
          {GUIDE_STEPS.map((name, i) => (
            <li key={name}>
              <button
                type="button"
                className={cx("bc-ec-guide-step", i === g.step && "bc-on", i < g.step && "bc-done")}
                aria-current={i === g.step ? "step" : undefined}
                disabled={!can(i)}
                onClick={() => toStep(i)}
              >
                <span className="bc-ec-guide-n" aria-hidden="true">
                  {i + 1}
                </span>
                {name}
              </button>
            </li>
          ))}
        </ol>
        <div className="bc-ec-guide-foot">
          <p className="bc-ec-guide-hint" role="status">
            {HINTS[g.step]}
          </p>
          <div className="bc-ec-guide-acts">
            {g.step > 2 && <Button size="dense" label="Back" onClick={() => toStep(g.step - 1)} />}
            {g.step > 2 && g.step < 5 && <Button size="dense" variant="primary" label="Next" onClick={() => toStep(g.step + 1)} />}
            {g.step === 5 && <Button size="dense" variant="primary" label="Finish" title="Leave the path; your board stays as it is" onClick={leave} />}
            <Button
              size="dense"
              label={g.tools ? "Hide the tools" : "Show all tools"}
              title={g.tools ? "Show only the tools this step needs" : "Show every tool, not only the ones this step needs"}
              on={g.tools}
              onClick={() => set({ tools: !g.tools })}
            />
            <Button size="dense" label="Leave" title="Leave the path; your board stays as it is" onClick={leave} />
          </div>
        </div>
      </nav>

      {own && g.step === 0 && (
        <FeaturePanel
          title="What are you making?"
          icon="pcb"
          className="bc-ec-card bc-ec-guide-card"
          cancel={{ label: "Leave", title: "Leave the path (Esc)", onClick: leave }}
          ok={
            mine
              ? { label: "Next", title: "Keep the schematic you have and go on", onClick: () => toStep(1) }
              : {
                  label: busy ? "Building" : "Pick my circuits",
                  title: "Place and join the circuits for these answers",
                  disabled: busy || !!stuck,
                  onClick: build,
                }
          }
        >
          {mine ? (
            <PanelNote>Your schematic already has parts, so the path carries on from them. Start a new model to build one from answers.</PanelNote>
          ) : (
            <>
              <FeatureRow label="Brain">
                <select
                  className="bc-select"
                  aria-label="Brain"
                  value={answers.brain}
                  onChange={(e) => answer({ brain: e.currentTarget.value as Answers["brain"] })}
                >
                  {BRAINS.map(([id, name]) => (
                    <option key={id} value={id}>
                      {name}
                    </option>
                  ))}
                </select>
              </FeatureRow>
              <FeatureRow label="Power">
                <select
                  className="bc-select"
                  aria-label="Power"
                  value={answers.power}
                  onChange={(e) => answer({ power: e.currentTarget.value as Answers["power"] })}
                >
                  {POWERS.map(([id, name]) => (
                    <option key={id} value={id}>
                      {name}
                    </option>
                  ))}
                </select>
              </FeatureRow>
              <div className="bc-ec-guide-starters" role="group" aria-label="Start from">
                <span className="bc-note">Start from</span>
                {STARTERS.map((st) => (
                  <Button key={st.name} size="dense" label={st.name} title={st.tip} onClick={() => list(st.parts)} />
                ))}
              </div>
              <ul className="bc-ec-guide-parts" aria-label="Parts on the board">
                {answers.parts.map((w) => {
                  const spec = kindOf(w.kind);
                  return (
                    <li key={w.kind}>
                      <span className="bc-ec-guide-part" title={spec.tip}>
                        {spec.name}
                      </span>
                      {spec.max > 1 ? (
                        <select
                          className="bc-select"
                          aria-label={`How many: ${spec.name}`}
                          value={w.qty}
                          onChange={(e) => list(answers.parts.map((x) => (x.kind === w.kind ? { ...x, qty: Number(e.currentTarget.value) } : x)))}
                        >
                          {Array.from({ length: spec.max }, (_, i) => i + 1).map((n) => (
                            <option key={n} value={n}>
                              {n}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <span className="bc-note">1</span>
                      )}
                      <Button
                        size="dense"
                        variant="secondary"
                        icon="trash"
                        aria-label={`Remove ${spec.name}`}
                        title="Take it off the list"
                        onClick={() => list(answers.parts.filter((x) => x.kind !== w.kind))}
                      />
                    </li>
                  );
                })}
              </ul>
              {toAdd.length > 0 && (
                <FeatureRow label="Add">
                  <select
                    className="bc-select"
                    aria-label="Add a part"
                    value=""
                    onChange={(e) => {
                      const kind = e.currentTarget.value as Kind;
                      if (kind) list([...answers.parts, { kind, qty: kindOf(kind).per }]);
                    }}
                  >
                    <option value="">Choose a part</option>
                    {toAdd.map((k) => (
                      <option key={k.kind} value={k.kind}>
                        {k.name}
                      </option>
                    ))}
                  </select>
                </FeatureRow>
              )}
              {answers.parts.length > 0 && (
                <p className="bc-note" role="status">
                  Uses {pins} of the {brainName}'s {BRAIN_PINS} pins.
                </p>
              )}
              {stuck && <PanelNote>{stuck}</PanelNote>}
              {cautions(answers).map((c) => (
                <PanelNote key={c}>{c}</PanelNote>
              ))}
              {g.built && <PanelNote>This builds the circuit again{design.board ? " and takes the board away" : ""}. Undo brings it back.</PanelNote>}
              {error && (
                <p className="bc-note bc-ec-guide-error" role="alert">
                  {error}
                </p>
              )}
            </>
          )}
        </FeaturePanel>
      )}

      {own && g.step === 1 && (
        <FeaturePanel
          title="Your circuit"
          icon="schematic"
          className="bc-ec-card bc-ec-guide-card"
          cancel={{ label: "Leave", title: "Leave the path (Esc)", onClick: leave }}
          ok={{
            label: design.board ? "Next" : "Looks right, make the board",
            title: design.board ? "Go on to the board" : "Put these parts on a board",
            onClick: makeBoard,
          }}
        >
          {plan.length > 0 ? (
            <ul className="bc-ec-guide-plan" aria-label="Circuits">
              {plan.map((p, i) => (
                <li key={`${p.id} ${i}`}>
                  <strong>{p.name}</strong>
                  <span className="bc-note">{p.note}</span>
                </li>
              ))}
            </ul>
          ) : (
            <PanelNote>
              Your schematic has {design.parts.length} {design.parts.length === 1 ? "part" : "parts"}. The path carries on from them.
            </PanelNote>
          )}
          {left.length > 0 && (
            <>
              <PanelNote>These are left for you to join by hand:</PanelNote>
              <ul className="bc-ec-guide-plan" aria-label="Left to do">
                {left.map((l) => (
                  <li key={l}>{l}</li>
                ))}
              </ul>
            </>
          )}
          {found !== null && (
            <p className="bc-ec-check-sum" role="status">
              {found ? `The rules check found ${found}. ` : "The rules check found nothing wrong."}
              {found && <Button size="dense" variant="secondary" label="Show them" onClick={() => eui.set({ card: "checks" })} />}
            </p>
          )}
          {g.built && <Button icon="sliders" label="Change my answers" onClick={() => toStep(0)} />}
        </FeaturePanel>
      )}

      {own && g.step === 2 && size && (
        <FeaturePanel
          title="Board shape"
          icon="pcb"
          className="bc-ec-card bc-ec-guide-card"
          cancel={{ label: "Leave", title: "Leave the path (Esc)", onClick: leave }}
          ok={{ label: "Use this board", title: "Go on to laying it out", onClick: () => toStep(3) }}
        >
          <PanelNote>
            Your board is {mm(size.w)} × {mm(size.h)} mm.
          </PanelNote>
          {box && fit.current ? (
            <FeatureRow label="Size">
              <select className="bc-select" aria-label="Size" value={isCard ? "card" : "fit"} onChange={(e) => sizeTo(e.currentTarget.value)}>
                <option value="fit">
                  Fit my parts, {mm(fit.current.w)} × {mm(fit.current.h)} mm
                </option>
                <option value="card" disabled={!roomy && !isCard}>
                  Credit card, {CARD.w} × {CARD.h} mm
                </option>
              </select>
            </FeatureRow>
          ) : (
            <PanelNote>This board takes its shape from your model or a standard, so it keeps it.</PanelNote>
          )}
          {box && !roomy && <PanelNote>Your parts need more room than a credit card.</PanelNote>}
          {!design.board?.standard && (
            <FeatureCheck
              label="Mounting holes"
              title="A hole for an M3 screw near each corner"
              on={holes > 0}
              onChange={(on) =>
                edit(
                  (d) => (!d.board ? d : on ? addMountingHoles(d) : { ...d, board: { ...d.board, holes: [] } }),
                  on ? "Add mounting holes" : "Remove mounting holes",
                )
              }
            />
          )}
          <PanelNote>Drag an edge or a corner of the board to make it any size.</PanelNote>
        </FeaturePanel>
      )}
    </>
  );
}
