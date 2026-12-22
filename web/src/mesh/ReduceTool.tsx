import { useEffect, useState, type RefObject } from "react";
import { FeaturePanel, FeatureRow, NumberField, PanelNote } from "@bettercad/ui";
import { addFinish, newId, type ModelDoc, type Part } from "../state/document";
import type { View3DHandle } from "../viewport/View3D";

export interface ReduceToolProps {
  parts: Part[];
  /** The body picked when the tool opened, if one was. */
  first: string | null;
  view: RefObject<View3DHandle>;
  record: (fn: (d: ModelDoc, at: number | undefined) => ModelDoc, label: string) => void;
  say: (text: string, bad?: boolean) => void;
  onHelp: (help: string | null) => void;
  onClose: () => void;
}

/** Why Reduce can't thin this body, or null when it can: it works on an imported mesh, before other steps change it. */
export function reduceRefusal(p: Part): string | null {
  if (!p.imported?.mesh || p.copy) return `${p.name} is not an imported mesh. Reduce thins STL and 3MF bodies`;
  if (p.ops?.some((o) => o.op !== "reduce" && o.op !== "smooth"))
    return `${p.name} has other steps on it. Reduce comes before them: roll the timeline back first`;
  return null;
}

/**
 * Reduce (#888): fewer triangles in the same shape, so a heavy mesh is lighter to work with. Loaded the first time it
 * is opened; the thinning itself runs in the kernel worker when the step is built.
 */
export function ReduceTool({ parts, first, view, record, say, onHelp, onClose }: ReduceToolProps) {
  const usable = (id: string | null) => {
    const p = parts.find((x) => x.id === id);
    return p && !reduceRefusal(p) ? p.id : null;
  };
  const [body, setBody] = useState<string | null>(() => usable(first));
  const [keep, setKeep] = useState(50);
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
        const why = reduceRefusal(picked);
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

  useEffect(() => onHelp(body ? "Set how much to keep, then OK." : "Click an imported mesh to thin."), [body, onHelp]);
  useEffect(() => () => onHelp(null), [onHelp]);

  const ok = !!part && keep >= 1 && keep <= 99;
  const done = () => {
    if (!part || !ok) return;
    const params = { type: "reduce" as const, part: part.id, refs: [], size: keep };
    record((d, at) => addFinish(d, params, newId("f"), at), "Reduce");
    say(`Thinned ${part.name} to ${keep}% of its triangles`);
    onClose();
  };

  return (
    <FeaturePanel
      title="Reduce"
      icon="reduce"
      cancel={{ title: "Leave the mesh as it is", onClick: onClose }}
      ok={{ title: "Thin the mesh", disabled: !ok, onClick: done }}
    >
      <FeatureRow label="Mesh">
        <span>{part?.name ?? "Click an imported mesh"}</span>
      </FeatureRow>
      <NumberField id="bc-reduce-keep" label="Keep" unit="%" value={keep} min={1} max={99} onCommit={setKeep} />
      <PanelNote>
        Fewer triangles in the same shape, so a heavy mesh is lighter to work with. Open edges stay where they are. A big mesh takes a few seconds.
      </PanelNote>
    </FeaturePanel>
  );
}
