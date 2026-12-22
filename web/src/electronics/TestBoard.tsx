import { useMemo, useState } from "react";
import type { ElectronicsDesign } from "@bettercad/electronics";
import { addTestPoints, boardTest } from "@bettercad/electronics/bringup";
import { Button, ESC, FeaturePanel, PanelNote, useEscape } from "@bettercad/ui";
import type { EEdit } from "./actions";

function saveText(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "text/x-python" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Test the board: when the boards come back, the voltages to check with a meter first, then a MicroPython script made
 * from the design that tries each light, button, sensor, servo and motor on the pins the board joins them to.
 */
export default function TestBoard({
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
  const t = useMemo(() => boardTest(design, { name, date: new Date().toISOString().slice(0, 10) }), [design, name]);
  const missing = t.voltages.filter((v) => !v.testPoint).length + (t.ground && !/^TP\d+$/.test(t.ground) ? 1 : 0);

  const addPoints = () => {
    const { added } = addTestPoints(design);
    if (!added.length) {
      setSaid("There's no clear spot for a test point near those nets. Place one with Test point on the ribbon.");
      return;
    }
    edit((d) => addTestPoints(d).design, "Add test points");
    setSaid(`Added ${added.join(", ")}. Route them to their nets, or press Lay it out again.`);
  };
  const copy = () =>
    void navigator.clipboard?.writeText(t.script).then(
      () => setSaid("Copied the script"),
      () => setSaid("Your browser didn't let the script be copied: save it instead"),
    );

  return (
    <FeaturePanel
      title="Test the board"
      icon="testPoint"
      className="bc-ec-card bc-ec-test"
      cancel={{ label: "Close", title: "Close the board test (Esc)", onClick: onClose }}
    >
      <PanelNote>
        {t.controller
          ? `When your boards arrive, check the voltages, then run the script on ${t.controller.ref} (${t.controller.name}) with MicroPython, in Thonny. Each test tells you what to do.`
          : t.why}
      </PanelNote>

      <h3 className="bc-ec-test-head">1. Check the voltages</h3>
      {t.voltages.length ? (
        <>
          <p className="bc-note">
            Power the board with nothing plugged in, set your meter to DC volts{t.ground ? `, and put the black probe on ${t.ground}` : ""}.
          </p>
          <table className="bc-ec-table bc-ec-test-table" aria-label="Voltages to check">
            <thead>
              <tr>
                <th scope="col">Red probe on</th>
                <th scope="col">Supply</th>
                <th scope="col">Should read</th>
              </tr>
            </thead>
            <tbody>
              {t.voltages.map((v) => (
                <tr key={v.net}>
                  <td>{v.at}</td>
                  <td>
                    {v.label}
                    {v.from && <span className="bc-ec-test-from"> from the {v.from.charAt(0).toLowerCase() + v.from.slice(1)}</span>}
                  </td>
                  <td>{v.expect.includes("to") ? v.expect : `${v.min} to ${v.max} V`}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="bc-note">If one is wrong, unplug the power and find the fault before you run the script.</p>
          {missing > 0 && design.board && (
            <Button
              size="dense"
              variant="secondary"
              label="Add test points"
              title="Put a pad a probe can land on for each supply and ground, near its own pads"
              disabled={readOnly}
              onClick={addPoints}
            />
          )}
        </>
      ) : (
        <p className="bc-note">The design names no supply voltages to check.</p>
      )}

      {t.controller && (
        <>
          <h3 className="bc-ec-test-head">2. Run the tests</h3>
          <ol className="bc-ec-test-list" aria-label="Tests the script runs">
            {t.tests.map((s) => (
              <li key={s.title}>
                <strong>{s.title}</strong>
                {s.pins.length > 0 && <span className="bc-ec-test-pins"> {s.pins.join(", ")}</span>}
                <br />
                {s.what}
              </li>
            ))}
          </ol>
          {t.untested.length > 0 && (
            <>
              <p className="bc-note">Not tested, because BetterCad can't tell what they do:</p>
              <ul className="bc-ec-test-list" aria-label="Pins not tested">
                {t.untested.map((u) => (
                  <li key={u.pin}>
                    {u.pin} goes to {u.goesTo}
                  </li>
                ))}
              </ul>
            </>
          )}
          <div className="bc-ec-set-row">
            <Button
              variant="primary"
              label="Save the script"
              title={`Save ${t.fileName} to copy onto the board`}
              onClick={() => saveText(t.fileName, t.script)}
            />
            <Button variant="secondary" label="Copy" title="Copy the script to paste into Thonny" onClick={copy} />
          </div>
        </>
      )}
      {said && <PanelNote live>{said}</PanelNote>}
    </FeaturePanel>
  );
}
