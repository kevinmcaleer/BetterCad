import { useMemo, useState } from "react";
import type { ElectronicsDesign } from "@bettercad/electronics";
import { SILK_HOUSES, autoCounts, clearAuto, labelBoard, labelPieces, labelPins, printProblems, sizeFor, tidySilk } from "@bettercad/electronics/pcb/silk";
import { Button, ESC, FeaturePanel, FeatureRow, PanelNote, useEscape } from "@bettercad/ui";
import type { EEdit } from "./actions";

const n = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

/**
 * Silkscreen (#1084, epic #1093): the labels a robot board wants, written for you. Pin labels beside each connector,
 * each piece's name by its parts, the board's name in a corner, a tidy that moves text off pads and holes, and a
 * check of every text against what PCBWay and JLCPCB print.
 */
export default function Silkscreen({
  design,
  name,
  edit,
  readOnly,
  onClose,
}: {
  design: ElectronicsDesign;
  name: string;
  edit: EEdit;
  readOnly?: boolean;
  onClose: () => void;
}) {
  useEscape(true, onClose, ESC.panel);
  const [said, setSaid] = useState("");
  const [title, setTitle] = useState(name);
  const [version, setVersion] = useState("v1");
  const counts = useMemo(() => autoCounts(design), [design]);
  const problems = useMemo(() => printProblems(design), [design]);
  const small = useMemo(() => [...new Set(problems.map((p) => p.text))], [problems]);

  /** Runs one of the makers, and says how many labels it wrote and how many found no room. */
  const make = (label: string, what: string, run: (d: ElectronicsDesign) => { design: ElectronicsDesign; made: number; left: number }, none: string) => {
    const r = run(design);
    if (!r.made) return setSaid(r.left ? `No ${what} had a clear place to go. Move parts apart, or write them with Text.` : none);
    edit((d) => run(d).design, label);
    setSaid(`Wrote ${n(r.made, what)}.${r.left ? ` ${n(r.left, what)} had no clear place and ${r.left === 1 ? "was" : "were"} left out.` : ""}`);
  };
  const tidy = () => {
    const r = tidySilk(design);
    if (!r.moved.length)
      return setSaid(
        r.stuck.length
          ? `${n(r.stuck.length, "text")} could not be moved clear. Move ${r.stuck.length === 1 ? "it" : "them"} by hand.`
          : "Nothing to tidy. Every text is clear.",
      );
    edit((d) => tidySilk(d).design, "Tidy the silkscreen");
    setSaid(`Moved ${n(r.moved.length, "text")} clear.${r.stuck.length ? ` ${n(r.stuck.length, "text")} had nowhere to go.` : ""}`);
  };
  const made = counts.pins + counts.pieces + (counts.title ? 1 : 0);

  return (
    <FeaturePanel
      title="Silkscreen"
      icon="text"
      className="bc-ec-card bc-ec-silk"
      cancel={{ label: "Close", title: "Close Silkscreen (Esc)", onClick: onClose }}
    >
      {!design.board ? (
        <PanelNote>Make the board first. Then come back to label it.</PanelNote>
      ) : (
        <>
          <PanelNote>The printed words on your board. Write the useful ones in one press, then tidy.</PanelNote>
          <div className="bc-ec-silk-row">
            <Button
              size="dense"
              variant="secondary"
              label={counts.pins ? "Label the pins again" : "Label the pins"}
              title="Print what is on each pin beside every header, socket and terminal"
              disabled={readOnly}
              onClick={() => make("Label the pins", "pin label", labelPins, "No connector pin has a named net to print.")}
            />
            <Button
              size="dense"
              variant="secondary"
              label={counts.pieces ? "Name the pieces again" : "Name the pieces"}
              title="Print each piece's name by its parts"
              disabled={readOnly}
              onClick={() => make("Name the pieces", "piece name", labelPieces, "This board has no pieces to name. Pieces come from Add a piece.")}
            />
          </div>
          <FeatureRow label="Board name">
            <input className="bc-text" aria-label="Board name" value={title} maxLength={32} onChange={(e) => setTitle(e.target.value)} />
          </FeatureRow>
          <FeatureRow label="Version">
            <input className="bc-text" aria-label="Version" value={version} maxLength={12} onChange={(e) => setVersion(e.target.value)} />
          </FeatureRow>
          <div className="bc-ec-silk-row">
            <Button
              size="dense"
              variant="secondary"
              label={counts.title ? "Update the name" : "Add the name"}
              title="Print the board's name and version in a corner"
              disabled={readOnly || !title.trim()}
              onClick={() => make("Add the board's name", "board name", (d) => labelBoard(d, title, version), "")}
            />
            <Button
              size="dense"
              variant="secondary"
              label="Tidy"
              title="Move text off pads, holes, the edge and other text"
              disabled={readOnly}
              onClick={tidy}
            />
            {made > 0 && (
              <Button
                size="dense"
                label="Take them off"
                title="Remove the labels written here. Text you wrote yourself stays."
                disabled={readOnly}
                onClick={() => {
                  edit((d) => clearAuto(d), "Take the written labels off");
                  setSaid(`Took off ${n(made, "label")}.`);
                }}
              />
            )}
          </div>

          <h3 className="bc-ec-test-head">Will it print</h3>
          <ul className="bc-ec-silk-houses">
            {SILK_HOUSES.map((h) => {
              const bad = problems.filter((p) => p.house === h.name);
              return (
                <li key={h.id}>
                  <strong>{h.name}</strong> prints capitals from {h.height} mm tall with lines from {h.stroke} mm.{" "}
                  {bad.length ? `${n(bad.length, "text")} will not print well. "${bad[0]!.words}": ${bad[0]!.why}.` : "Every text is big enough."}
                </li>
              );
            })}
          </ul>
          {small.length > 0 && (
            <p className="bc-note">Select the text on the board and set its size to {sizeFor(1)} mm or more. A capital is about three quarters of the size.</p>
          )}
          <p className="bc-note">
            Limits read from each maker's own pages on {SILK_HOUSES[0].read}. Ink within 0.15 mm of a pad is cut away when the files are made.
          </p>
        </>
      )}
      <PanelNote live>{said}</PanelNote>
    </FeaturePanel>
  );
}
