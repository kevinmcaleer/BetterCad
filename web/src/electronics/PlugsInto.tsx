import { useEffect, useId, useState } from "react";
import { inflate, type ComponentDef, type ElectronicsDesign } from "@bettercad/electronics";
import { STANDARDS, leaveStandard, standardLocked, standardOf, unlockStandard, applyStandard as buildTo } from "@bettercad/electronics/standards";
import { Button, FeatureRow, PanelNote } from "@bettercad/ui";
import type { EEdit } from "./actions";
import { loadStarter } from "./starter";

/** A part of the library by its id, once the library is here. */
export type PartLookup = (id: string) => ComponentDef | undefined;

/**
 * "What does it plug into?" (#957): makes the board an Arduino shield or a Raspberry Pi HAT, to the maker's drawing.
 * The outline, the host's connector and the mounting holes are set and locked; Unlock lets you break the standard on
 * purpose. `parts` stands in for the starter library in tests.
 */
export default function PlugsInto({ design, edit, readOnly, parts }: { design: ElectronicsDesign; edit: EEdit; readOnly?: boolean; parts?: PartLookup }) {
  const id = useId();
  const board = design.board;
  const std = standardOf(board);
  const locked = standardLocked(board);
  const options = board?.standard?.options ?? [];
  const [lookup, setLookup] = useState<PartLookup | null>(() => parts ?? null);
  const [said, setSaid] = useState("");
  useEffect(() => {
    if (parts) return;
    let live = true;
    loadStarter().then(
      (pack) => {
        if (!live) return;
        setLookup(() => (part: string) => {
          const found = pack.parts.find((p) => p.id === part);
          return found && inflate(pack, found);
        });
      },
      () => live && setSaid("The parts library did not load, so the board cannot change what it plugs into. Check your connection and open this again."),
    );
    return () => {
      live = false;
    };
  }, [parts]);

  const use = (to: string, with_: string[] = []) => {
    const next = STANDARDS.find((s) => s.id === to);
    if (!next) {
      edit(leaveStandard, "Make it a board of its own");
      setSaid("The board is its own now. Its outline, connector and holes stay, and are yours to change.");
      return;
    }
    if (!lookup) return;
    const made = buildTo(design, next, lookup, with_);
    if (!made) return setSaid(`The parts library has no ${next.connector.value}, so the board stays as it is.`);
    edit((d) => buildTo(d, next, lookup, with_)?.design ?? d, `Make the board ${next.article} ${next.name}`);
    setSaid(made.said.join(" "));
  };

  return (
    <fieldset className="bc-ec-set" disabled={readOnly}>
      <legend>What it plugs into</legend>
      <FeatureRow label="Plugs into">
        <select
          className="bc-select"
          aria-label="What the board plugs into"
          value={std?.id ?? ""}
          disabled={!lookup && !std}
          onChange={({ target: { value } }) => use(value)}
        >
          <option value="">Nothing, it is its own board</option>
          {STANDARDS.map((s) => (
            <option key={s.id} value={s.id} disabled={!lookup}>
              {s.answer}
            </option>
          ))}
        </select>
      </FeatureRow>
      {std && (
        <>
          <PanelNote>
            {locked
              ? `${std.summary} The outline, ${std.connector.value} and ${std.holes.length} mounting holes are locked to the standard.`
              : `You unlocked ${std.name}. The outline, connector and holes move freely, so check the board still fits before you order.`}
          </PanelNote>
          {std.options.map((o) => (
            <label key={o.id} className="bc-ec-fitted">
              <input
                type="checkbox"
                id={`${id}-${o.id}`}
                checked={options.includes(o.id)}
                disabled={readOnly || !lookup || !locked}
                onChange={({ target: { checked } }) => use(std.id, checked ? [...options, o.id] : options.filter((x) => x !== o.id))}
              />
              {o.label}
            </label>
          ))}
          <div className="bc-ec-set-row">
            {locked ? (
              <Button
                size="dense"
                variant="secondary"
                label="Unlock the standard"
                title="Let the outline, connector and holes move. The board may no longer fit"
                onClick={() => {
                  edit((d) => unlockStandard(d), `Unlock ${std.name}`);
                  setSaid("");
                }}
              />
            ) : (
              <Button
                size="dense"
                variant="primary"
                label="Put it back to the standard"
                title="Move the outline, connector and holes back where the standard has them, and lock them"
                disabled={!lookup}
                onClick={() => use(std.id, options)}
              />
            )}
          </div>
          <PanelNote>
            Sizes read from {std.sources.outline.title}, {std.sources.outline.checked}.
          </PanelNote>
        </>
      )}
      {said && <PanelNote live>{said}</PanelNote>}
    </fieldset>
  );
}
