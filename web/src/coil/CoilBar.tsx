import { Button, FeaturePanel, FeatureRow, NumberField, PanelNote } from "@bettercad/ui";
import { coilPitch, type CoilHand, type CoilSection, type ExtrudeOperation } from "../state/document";
import type { CoilSession } from "./useCoil";

const SECTIONS: { id: CoilSection; label: string; title: string }[] = [
  { id: "circle", label: "Round", title: "A round wire, like a spring" },
  { id: "square", label: "Square", title: "A square wire, like a flat spring or a square thread" },
];
const HANDS: { id: CoilHand; label: string; title: string }[] = [
  { id: "right", label: "Right", title: "Winds like a normal screw thread" },
  { id: "left", label: "Left", title: "Winds the other way" },
];
const OPS: { id: ExtrudeOperation; label: string; title: string }[] = [
  { id: "new", label: "New body", title: "Make the coil a body of its own" },
  { id: "join", label: "Join", title: "Join the coil to the body it stands on" },
  { id: "cut", label: "Cut", title: "Cut the coil out of the body it stands on, like a thread" },
];

const round = (n: number) => Math.round(n * 100) / 100;

/** The panel for Coil: its sizes, section, hand and what it does to the body it stands on. */
export function CoilBar({ x, error, onCancel }: { x: CoilSession; error?: string; onCancel: () => void }) {
  const f = x.feature;
  if (!f) {
    return (
      <FeaturePanel title="Coil" icon="coil" cancel={{ title: "Put the tool down", onClick: onCancel }}>
        <PanelNote>{x.help}</PanelNote>
      </FeaturePanel>
    );
  }
  const onBody = !!f.targets?.length;
  return (
    <FeaturePanel
      title="Coil"
      icon="coil"
      onFieldEnter={() => x.done()}
      cancel={{ title: "Take the coil back", onClick: x.cancel }}
      ok={{ title: "Keep the coil", onClick: x.done }}
    >
      <NumberField label="Diameter" unit="mm" value={f.diameter} min={0.1} onCommit={(v) => x.change({ diameter: v })} />
      <NumberField label="Turns" unit="none" value={f.turns} min={0.1} onCommit={(v) => x.change({ turns: v })} />
      <NumberField label="Height" unit="mm" value={f.height} onCommit={(v) => x.change({ height: v })} />
      <PanelNote>{`Turns ${round(Math.abs(coilPitch(f)))} mm apart`}</PanelNote>
      <FeatureRow label="Section">
        <span role="group" aria-label="Section" className="bc-segmented">
          {SECTIONS.map((s) => (
            <Button key={s.id} label={s.label} title={s.title} on={f.section === s.id} onClick={() => x.change({ section: s.id })} />
          ))}
        </span>
      </FeatureRow>
      <NumberField label={f.section === "circle" ? "Wire" : "Side"} unit="mm" value={f.size} min={0.1} onCommit={(v) => x.change({ size: v })} />
      <FeatureRow label="Winds">
        <span role="group" aria-label="Winds" className="bc-segmented">
          {HANDS.map((h) => (
            <Button key={h.id} label={h.label} title={h.title} on={f.hand === h.id} onClick={() => x.change({ hand: h.id })} />
          ))}
        </span>
      </FeatureRow>
      <FeatureRow label="Make">
        <span role="group" aria-label="Operation" className="bc-segmented">
          {OPS.map((o) => (
            <Button
              key={o.id}
              label={o.label}
              title={o.id !== "new" && !onBody ? "Place the coil on a body's face to join or cut it" : o.title}
              on={f.operation === o.id}
              disabled={o.id !== "new" && !onBody}
              onClick={() => x.change({ operation: o.id })}
            />
          ))}
        </span>
      </FeatureRow>
      <PanelNote>{x.help}</PanelNote>
      {error && <PanelNote tone="error">{error}</PanelNote>}
    </FeaturePanel>
  );
}
