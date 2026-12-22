import { useEffect, useState, type RefObject } from "react";
import { FeaturePanel, FeatureRow, NumberField, PanelNote, type IconName } from "@bettercad/ui";
import { addFinish, newId, type ModelDoc, type Part } from "../state/document";
import type { View3DHandle } from "../viewport/View3D";

/** What every mesh tool's panel is handed by the editor. */
export interface MeshToolProps {
  parts: Part[];
  /** The body picked when the tool opened, if one was. */
  first: string | null;
  view: RefObject<View3DHandle>;
  record: (fn: (d: ModelDoc, at: number | undefined) => ModelDoc, label: string) => void;
  say: (text: string, bad?: boolean) => void;
  onHelp: (help: string | null) => void;
  onClose: () => void;
}

/** One mesh tool: a body to click, one number, and the timeline step OK records. */
export interface MeshStep {
  type: "reduce" | "smooth" | "weld" | "remesh" | "scale" | "tessellate";
  title: string;
  icon: IconName;
  /** The body row's label and what it says before a body is picked. */
  row: string;
  ask: string;
  /** Why this body can't be used, or null when it can. */
  refusal: (p: Part) => string | null;
  field: { id: string; label: string; unit: "mm" | "%"; start: number; min: number; max: number };
  /** The status line before and after a body is picked. */
  help: [string, string];
  okTitle: string;
  cancelTitle: string;
  said: (name: string, value: number) => string;
  note: string;
}

/** A mesh: an imported STL or 3MF, or a body after Tessellate. Reduce, Smooth and Weld work on one. */
export function notMesh(p: Part): string | null {
  if ((!p.imported?.mesh && !p.ops?.some((o) => o.op === "tessellate")) || p.copy) return `${p.name} is not a mesh. Use Tessellate on it first`;
  return null;
}

/**
 * The panel the mesh tools share (#847): click a body, set one number, OK records the step. The work itself runs in
 * the kernel worker when the step is built.
 */
export function MeshStepTool({ step, parts, first, view, record, say, onHelp, onClose }: MeshToolProps & { step: MeshStep }) {
  const usable = (id: string | null) => {
    const p = parts.find((x) => x.id === id);
    return p && !step.refusal(p) ? p.id : null;
  };
  const [body, setBody] = useState<string | null>(() => usable(first));
  const [value, setValue] = useState(step.field.start);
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
        const why = step.refusal(picked);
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
  }, [view, parts, say, step]);

  useEffect(() => onHelp(step.help[body ? 1 : 0]), [body, onHelp, step]);
  useEffect(() => () => onHelp(null), [onHelp]);

  const ok = !!part && value >= step.field.min && value <= step.field.max;
  const done = () => {
    if (!part || !ok) return;
    const params = { type: step.type, part: part.id, refs: [], size: value };
    record((d, at) => addFinish(d, params, newId("f"), at), step.title);
    say(step.said(part.name, value));
    onClose();
  };

  return (
    <FeaturePanel
      title={step.title}
      icon={step.icon}
      cancel={{ title: step.cancelTitle, onClick: onClose }}
      ok={{ title: step.okTitle, disabled: !ok, onClick: done }}
    >
      <FeatureRow label={step.row}>
        <span>{part?.name ?? step.ask}</span>
      </FeatureRow>
      <NumberField
        id={step.field.id}
        label={step.field.label}
        unit={step.field.unit}
        value={value}
        min={step.field.min}
        max={step.field.max}
        onCommit={setValue}
      />
      <PanelNote>{step.note}</PanelNote>
    </FeaturePanel>
  );
}
