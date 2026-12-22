import { useEffect, useState, type RefObject } from "react";
import { FeaturePanel, FeatureRow, NumberField, PanelNote } from "@bettercad/ui";
import { addFinish, newId, type ModelDoc, type Part } from "../state/document";
import type { View3DHandle } from "../viewport/View3D";

export interface SmoothToolProps {
  parts: Part[];
  /** The body picked when the tool opened, if one was. */
  first: string | null;
  view: RefObject<View3DHandle>;
  record: (fn: (d: ModelDoc, at: number | undefined) => ModelDoc, label: string) => void;
  say: (text: string, bad?: boolean) => void;
  onHelp: (help: string | null) => void;
  onClose: () => void;
}

/** Why Smooth can't work on this body, or null when it can: it works on an imported mesh, before other steps change it. */
export function smoothRefusal(p: Part): string | null {
  if (!p.imported?.mesh || p.copy) return `${p.name} is not an imported mesh. Smooth works on STL and 3MF bodies`;
  if (p.ops?.some((o) => o.op !== "reduce" && o.op !== "smooth"))
    return `${p.name} has other steps on it. Smooth comes before them: roll the timeline back first`;
  return null;
}

/**
 * Smooth (#890): bumps and layer lines evened out without the part shrinking. Loaded the first time it is opened; the
 * smoothing itself runs in the kernel worker when the step is built.
 */
export function SmoothTool({ parts, first, view, record, say, onHelp, onClose }: SmoothToolProps) {
  const usable = (id: string | null) => {
    const p = parts.find((x) => x.id === id);
    return p && !smoothRefusal(p) ? p.id : null;
  };
  const [body, setBody] = useState<string | null>(() => usable(first));
  const [strength, setStrength] = useState(50);
  const part = parts.find((p) => p.id === body) ?? null;

  // The body goes away (undo, delete): ask again.
  useEffect(() => {
    if (body && !part) setBody(null);
  }, [body, part]);

  useEffect(() => {
    const eng = view.current?.engine();
    if (!eng) return;
    eng.setInput({
      move: (p, _m, pressed) => {
        if (!pressed) eng.showHover(eng.pick(p.x, p.y, "body"));
      },
      down: (p) => {
        const hit = eng.pick(p.x, p.y, "body");
        const picked = hit && parts.find((x) => x.id === hit.body);
        if (!picked) return false;
        const why = smoothRefusal(picked);
        if (why) say(why, true);
        else setBody(picked.id);
        return true;
      },
      leave: () => eng.showHover(null),
    });
    return () => {
      eng.setInput(null);
      eng.showHover(null);
    };
  }, [view, parts, say]);

  useEffect(() => onHelp(body ? "Set the strength, then OK." : "Click an imported mesh to smooth."), [body, onHelp]);
  useEffect(() => () => onHelp(null), [onHelp]);

  const ok = !!part && strength >= 1 && strength <= 100;
  const done = () => {
    if (!part || !ok) return;
    const params = { type: "smooth" as const, part: part.id, refs: [], size: strength };
    record((d, at) => addFinish(d, params, newId("f"), at), "Smooth");
    say(`Smoothed ${part.name}, strength ${strength}%`);
    onClose();
  };

  return (
    <FeaturePanel
      title="Smooth"
      icon="smooth"
      cancel={{ title: "Leave the mesh as it is", onClick: onClose }}
      ok={{ title: "Smooth the mesh", disabled: !ok, onClick: done }}
    >
      <FeatureRow label="Mesh">
        <span>{part?.name ?? "Click an imported mesh"}</span>
      </FeatureRow>
      <NumberField id="bc-smooth-strength" label="Strength" unit="%" value={strength} min={1} max={100} onCommit={setStrength} />
      <PanelNote>Evens out bumps and layer lines without shrinking the part. Sharp corners soften too, so start low. Open edges stay where they are.</PanelNote>
    </FeaturePanel>
  );
}
