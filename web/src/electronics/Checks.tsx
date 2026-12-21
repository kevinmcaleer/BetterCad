import { useEffect, useId, useMemo, useRef, useState } from "react";
import { inflate, type CheckLevel, type ElectronicsDesign } from "@bettercad/electronics";
import { RULES, check, levelOf, setLevel, tally, tallyText, waive, type CheckResult } from "@bettercad/electronics/erc";
import type { ReactNode } from "react";
import { FIXES, blockWords, fixGroup, groupChecks, blockForFix, type CheckGroup } from "@bettercad/electronics/checkGroups";
import { Button, ESC, FeaturePanel, MenuButton, PanelNote, cx, useEscape } from "@bettercad/ui";
import type { EEdit } from "./actions";
import { PinTable } from "./PinTable";
import { eui } from "./ui";

let shown = 0;

type Result = CheckResult<string>;

/** Goes to a result: its sheet, its parts picked, its spot ringed in the middle of the view. */
export function showResult(design: ElectronicsDesign, r: Result): void {
  if (r.board || eui.get().view === "pcb") {
    eui.set({ selected: r.parts, net: null, spot: r.at ? { sheet: "board", at: r.at, n: (shown += 1) } : null });
    return;
  }
  const parts = new Set(r.parts);
  const sheet = design.sheets.find((s) => s.id === r.sheet) ?? design.sheets.find((s) => s.symbols.some((y) => parts.has(y.part)));
  eui.set({
    ...(sheet ? { sheet: sheet.id } : {}),
    selected: sheet?.symbols.filter((y) => parts.has(y.part)).map((y) => y.id) ?? [],
    spot: sheet && r.at ? { sheet: sheet.id, at: r.at, n: (shown += 1) } : null,
  });
}

const LEVELS: { id: CheckLevel; label: string }[] = [
  { id: "error", label: "Error" },
  { id: "warning", label: "Warning" },
  { id: "ignore", label: "Ignore" },
];

export interface ChecksPanelProps {
  design: ElectronicsDesign;
  edit: EEdit;
  readOnly?: boolean;
  onClose: () => void;
  title: string;
  results: Result[];
  rules: { id: string; label: string; level: Exclude<CheckLevel, "ignore"> }[];
  /** What to say when nothing is found. */
  clean: string;
  onWaive: (d: ElectronicsDesign, key: string, note?: string) => ElectronicsDesign;
  children?: ReactNode;
  /** More to choose under the rules: the schematic's pin table (#738). */
  more?: ReactNode;
}

/**
 * The rules check (#634): what is wrong with the schematic, each with what to do about it. Click one to go to it.
 * A result can be waived with a note, and each rule can be made an error, a warning or left out.
 */
export default function ChecksCard(p: { design: ElectronicsDesign; edit: EEdit; readOnly?: boolean; onClose: () => void }) {
  const results = useMemo(() => check(p.design), [p.design]);
  return (
    <ChecksPanel
      {...p}
      title="Rules check"
      results={results}
      rules={RULES}
      clean={p.design.parts.length ? "No problems found." : "Nothing to check yet. Place some parts first."}
      onWaive={waive}
      more={<PinTable design={p.design} edit={p.edit} readOnly={p.readOnly} />}
    />
  );
}

/** The card both checks share: the schematic's rules and the board's (#644) list, waive and set levels the same way. */
export function ChecksPanel({ design, edit, readOnly, onClose, title, results, rules: ruleList, clean, onWaive, children, more }: ChecksPanelProps) {
  const id = useId();
  // A block's own nets read by the block's name on the sheet (#940).
  const words = useMemo(() => blockWords(design), [design]);
  const said = useMemo(() => results.map((r) => ({ ...r, text: words(r.text) })), [results, words]);
  const live = said.filter((r) => r.waived === undefined);
  const waived = said.filter((r) => r.waived !== undefined);
  // One line for each cause, worst first (#940): the count is of causes, not of results.
  const groups = useMemo(() => groupChecks(said, (rule) => ruleList.find((r) => r.id === rule)?.label ?? rule), [said, ruleList]);
  const count = {
    errors: groups.filter((g) => g.level === "error").length,
    warnings: groups.filter((g) => g.level === "warning").length,
    waived: tally(results).waived,
  };
  const [open, setOpen] = useState<string | null>(null);
  const [failed, setFailed] = useState("");
  const now = useRef(design);
  now.current = design;
  const [at, setAt] = useState<string | null>(null);
  const [waiving, setWaiving] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [rules, setRules] = useState(false);
  const close = () => {
    eui.set({ spot: null });
    onClose();
  };
  useEscape(true, close, ESC.panel);
  // The spot's ring goes when the card does, however it is closed.
  useEffect(() => () => eui.set({ spot: null }), []);

  const go = (r: Result) => {
    setAt(r.key);
    showResult(design, r);
  };
  const step = (by: number) => {
    if (!live.length) return;
    const i = live.findIndex((r) => r.key === at);
    go(live[(i < 0 ? (by > 0 ? 0 : live.length - 1) : i + by + live.length) % live.length]!);
  };

  const fix = (g: CheckGroup) => {
    setFailed("");
    if (g.fix === "route") return eui.set({ card: "autoroute", spot: null });
    const done = (next: ElectronicsDesign | string) => {
      if (typeof next === "string") {
        setFailed(next);
        const first = g.results[0];
        if (first) go(first);
        return;
      }
      edit(() => next, FIXES[g.fix!].step);
    };
    if (g.fix === "pull-ups") {
      // The resistor comes from the starter parts, which load the first time they are asked for.
      void import("./starter")
        .then((m) => m.loadStarter())
        .then(
          (pack) => {
            const part = pack.parts.find((p) => p.id === "resistor");
            return part && inflate(pack, part);
          },
          () => undefined,
        )
        .then((resistor) => done(fixGroup(now.current, g, resistor ? { resistor } : {})));
      return;
    }
    if (g.fix === "add-id" || g.fix === "add-shifter" || g.fix === "add-guard") {
      const fix = g.fix;
      // The block and its parts load the first time they are asked for.
      void Promise.all([
        import("./starter").then((m) => m.loadStarter()),
        import("@bettercad/electronics/library/blocks"),
        import("@bettercad/electronics/blocks"),
      ])
        .then(
          ([pack, lib, blocks]) => {
            const spec = lib.STARTER_BLOCKS.find((b) => b.id === blockForFix(now.current, fix));
            return (
              spec &&
              blocks.buildBlock(spec, (id) => {
                const part = pack.parts.find((p) => p.id === id);
                return part && inflate(pack, part);
              })
            );
          },
          () => undefined,
        )
        .then((block) => done(fixGroup(now.current, g, block ? { block } : {})));
      return;
    }
    done(fixGroup(design, g));
  };
  const fixButton = (g: CheckGroup) =>
    g.fix && !readOnly ? <Button size="dense" variant="primary" label={FIXES[g.fix].label} title={FIXES[g.fix].title} onClick={() => fix(g)} /> : null;

  const row = (r: Result, more?: ReactNode) => (
    <li key={r.key} className={cx(`bc-ec-check-${r.waived !== undefined ? "waived" : r.level}`, at === r.key && "bc-on")}>
      <button type="button" className="bc-ec-check-go" aria-current={at === r.key || undefined} onClick={() => go(r)}>
        <span className="bc-ec-check-level">{r.waived !== undefined ? "Waived" : r.level === "error" ? "Error" : "Warning"}</span>
        <span className="bc-ec-check-text">{r.text}</span>
        <span className="bc-note">{r.waived !== undefined ? r.waived || "No note" : r.fix}</span>
      </button>
      {!readOnly &&
        (r.waived !== undefined ? (
          <Button
            size="dense"
            variant="secondary"
            label="Bring back"
            title="Count this result again"
            onClick={() => edit((d) => onWaive(d, r.key), "Bring a check back")}
          />
        ) : waiving === r.key ? (
          <form
            className="bc-ec-check-waive"
            onSubmit={(e) => {
              e.preventDefault();
              edit((d) => onWaive(d, r.key, note), "Waive a check");
              setWaiving(null);
            }}
          >
            <input
              className="bc-text"
              aria-label="Why it is fine"
              placeholder="Why it is fine"
              autoFocus
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
            <Button size="dense" variant="secondary" type="submit" label="Waive" />
            <Button size="dense" variant="secondary" label="Keep" title="Leave the result as it is" onClick={() => setWaiving(null)} />
          </form>
        ) : (
          <div className="bc-ec-check-acts">
            {more}
            <MenuButton
              label={`More for: ${r.text}`}
              entries={[
                {
                  id: "waive",
                  label: "Waive it, with a note",
                  onSelect: () => {
                    setNote("");
                    setWaiving(r.key);
                  },
                },
              ]}
              trigger={(props) => <Button {...props} size="dense" variant="secondary" label="More" title="More: waive this one if it is fine as it is" />}
            />
          </div>
        ))}
    </li>
  );

  /** A cause: one result as its own line, or a line that opens to show each of its results. */
  const cause = (g: CheckGroup) => {
    if (g.results.length === 1) return row(g.results[0]!, fixButton(g));
    const shown = open === g.rule;
    return (
      <li key={g.rule} className={`bc-ec-check-${g.level}`}>
        <button type="button" className="bc-ec-check-go" aria-expanded={shown} onClick={() => setOpen(shown ? null : g.rule)}>
          <span className="bc-ec-check-level">{g.level === "error" ? "Error" : "Warning"}</span>
          <span className="bc-ec-check-text">{g.title}</span>
          <span className="bc-note">{shown ? g.hint : `${g.hint} Click to list them.`}</span>
        </button>
        {fixButton(g)}
        {shown && (
          <ul className="bc-ec-check-list bc-ec-check-inside" aria-label={g.title}>
            {g.results.map((r) => row(r))}
          </ul>
        )}
      </li>
    );
  };

  return (
    <FeaturePanel
      title={title}
      icon="rulesCheck"
      className="bc-ec-card bc-ec-checks"
      cancel={{ label: "Close", title: "Close the rules check (Esc)", onClick: close }}
    >
      <p className="bc-ec-check-sum" role="status">
        {live.length ? `${tallyText(count)} to look at.` : clean}
        {count.waived > 0 && ` ${count.waived} waived.`}
      </p>
      {live.length > 1 && (
        <div className="bc-ec-library-tools">
          <Button size="dense" variant="secondary" label="Previous" title="Go to the result before" onClick={() => step(-1)} />
          <Button size="dense" variant="secondary" label="Next" title="Go to the next result" onClick={() => step(1)} />
        </div>
      )}
      {children}
      {failed && <PanelNote live>{failed}</PanelNote>}
      {results.length > 0 && (
        <ul className="bc-ec-check-list" aria-label="Results">
          {groups.map(cause)}
          {waived.map((r) => row(r))}
        </ul>
      )}
      <button type="button" className="bc-ec-check-rules" aria-expanded={rules} aria-controls={`${id}r`} onClick={() => setRules(!rules)}>
        {rules ? "Hide the rules" : "Choose the rules"}
      </button>
      {rules && (
        <div id={`${id}r`} className="bc-ec-rule-list">
          {ruleList.map((r) => (
            <label key={r.id}>
              <span>{r.label}</span>
              <select
                className="bc-select"
                value={levelOf(design, r)}
                disabled={readOnly}
                onChange={({ target: { value } }) => edit((d) => setLevel(d, r.id, value as CheckLevel, ruleList), "Change a rule")}
              >
                {LEVELS.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.label}
                  </option>
                ))}
              </select>
            </label>
          ))}
          {more}
          <PanelNote>The rules are kept with the model.</PanelNote>
        </div>
      )}
    </FeaturePanel>
  );
}
