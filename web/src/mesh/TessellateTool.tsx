import { useEffect, useState, type RefObject } from "react";
import { FeaturePanel, FeatureRow, NumberField, PanelNote } from "@bettercad/ui";
import { addFinish, newId, type ModelDoc, type Part } from "../state/document";
import type { View3DHandle } from "../viewport/View3D";

export interface TessellateToolProps {
  parts: Part[];
  /** The body picked when the tool opened, if one was. */
  first: string | null;
  view: RefObject<View3DHandle>;
  record: (fn: (d: ModelDoc, at: number | undefined) => ModelDoc, label: string) => void;
  say: (text: string, bad?: boolean) => void;
  onHelp: (help: string | null) => void;
  onClose: () => void;
}

/** Why Tessellate can't work on this body, or null when it can: it makes a mesh of a body that is not one yet. */
export function tessellateRefusal(p: Part): string | null {
  if (p.imported?.mesh || p.ops?.some((o) => o.op === "tessellate")) return `${p.name} is already a mesh`;
  return null;
}

/**
 * Tessellate (#896): a solid or surface turned into a mesh of flat triangles, for Smooth and Reduce to work on. Loaded
 * the first time it is opened; the meshing runs in the kernel worker when the step is built.
 */
export function TessellateTool({ parts, first, view, record, say, onHelp, onClose }: TessellateToolProps) {
  const usable = (id: string | null) => {
    const p = parts.find((x) => x.id === id);
    return p && !tessellateRefusal(p) ? p.id : null;
  };
  const [body, setBody] = useState<string | null>(() => usable(first));
  const [within, setWithin] = useState(0.1);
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
        const why = tessellateRefusal(picked);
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

  useEffect(() => onHelp(body ? "Set how close the mesh keeps to the body, then OK." : "Click a body to make a mesh of."), [body, onHelp]);
  useEffect(() => () => onHelp(null), [onHelp]);

  const ok = !!part && within >= 0.01 && within <= 5;
  const done = () => {
    if (!part || !ok) return;
    const params = { type: "tessellate" as const, part: part.id, refs: [], size: within };
    record((d, at) => addFinish(d, params, newId("f"), at), "Tessellate");
    say(`Made ${part.name} a mesh, within ${within} mm`);
    onClose();
  };

  return (
    <FeaturePanel
      title="Tessellate"
      icon="tessellate"
      cancel={{ title: "Leave the body as it is", onClick: onClose }}
      ok={{ title: "Make the body a mesh", disabled: !ok, onClick: done }}
    >
      <FeatureRow label="Body">
        <span>{part?.name ?? "Click a body"}</span>
      </FeatureRow>
      <NumberField id="bc-tessellate-within" label="Within" unit="mm" value={within} min={0.01} max={5} onCommit={setWithin} />
      <PanelNote>
        Turns the body into flat triangles that stay this close to its shape: smaller is finer and slower. After this, Smooth and Reduce work on it; fillets and
        other exact tools do not. The mesh follows the body when earlier steps change.
      </PanelNote>
    </FeaturePanel>
  );
}
