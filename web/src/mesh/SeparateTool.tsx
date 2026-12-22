import { useEffect, useState, type RefObject } from "react";
import { FeaturePanel, FeatureRow, PanelNote } from "@bettercad/ui";
import { addSeparate, newId, type ModelDoc, type Part } from "../state/document";
import type { KernelView } from "../kernel/useKernel";
import type { View3DHandle } from "../viewport/View3D";

export interface SeparateToolProps {
  doc: ModelDoc;
  /** The step the timeline is rolled back to, or undefined at the end. */
  at: number | undefined;
  parts: Part[];
  /** The body picked when the tool opened, if one was. */
  first: string | null;
  call: KernelView["call"];
  view: RefObject<View3DHandle>;
  record: (fn: (d: ModelDoc, at: number | undefined) => ModelDoc, label: string) => void;
  say: (text: string, bad?: boolean) => void;
  onHelp: (help: string | null) => void;
  onClose: () => void;
}

/**
 * Separate (#893): a download that is several parts in one body becomes a body for each. The card counts the pieces
 * first, so you know what OK will make. Loaded the first time it is opened.
 */
export function SeparateTool({ doc, at, parts, first, call, view, record, say, onHelp, onClose }: SeparateToolProps) {
  const [body, setBody] = useState<string | null>(() => (parts.some((p) => p.id === first) ? first : null));
  const [pieces, setPieces] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const part = parts.find((p) => p.id === body) ?? null;

  // The body goes away (undo, delete): ask again.
  useEffect(() => {
    if (body && !part) setBody(null);
  }, [body, part]);

  useEffect(() => {
    setPieces(null);
    setError(null);
    if (!body) return;
    const c = call("check", { doc, upTo: at, body });
    if (!c) return setError("The modeller is still loading. Try again in a moment.");
    let live = true;
    c.then(
      (r) => live && setPieces(r.shells),
      (e: unknown) => live && setError(e instanceof Error ? e.message : "The pieces could not be counted."),
    );
    return () => {
      live = false;
      c.cancel();
    };
  }, [call, doc, at, body]);

  useEffect(() => {
    const eng = view.current?.engine();
    if (!eng) return;
    eng.setInput({
      move: (p, _m, pressed) => {
        if (!pressed) eng.showHover(eng.pick(p.x, p.y, "body"));
      },
      down: (p) => {
        const hit = eng.pick(p.x, p.y, "body");
        if (!hit || !parts.some((x) => x.id === hit.body)) return false;
        setBody(hit.body);
        return true;
      },
      leave: () => eng.showHover(null),
    });
    return () => {
      eng.setInput(null);
      eng.showHover(null);
    };
  }, [view, parts]);

  useEffect(() => onHelp(body ? "OK makes a body for each piece." : "Click a body made of separate pieces."), [body, onHelp]);
  useEffect(() => () => onHelp(null), [onHelp]);

  const ok = !!part && pieces !== null && pieces > 1;
  const done = () => {
    if (!part || !ok) return;
    const n = pieces;
    record((d, i) => addSeparate(d, part.id, n, newId("f"), i), "Separate");
    say(`Separated ${part.name} into ${n} bodies`);
    onClose();
  };

  return (
    <FeaturePanel
      title="Separate"
      icon="separate"
      cancel={{ title: "Leave the body as it is", onClick: onClose }}
      ok={{ title: "Make a body for each piece", disabled: !ok, onClick: done }}
    >
      <FeatureRow label="Body">
        <span>{part?.name ?? "Click a body"}</span>
      </FeatureRow>
      {part && (
        <FeatureRow label="Pieces">
          <span role="status">{error ? "Not counted" : pieces === null ? "Counting…" : pieces}</span>
        </FeatureRow>
      )}
      {error && <PanelNote tone="error">{error}</PanelNote>}
      {part && pieces === 1 && <PanelNote>{part.name} is one piece, so there is nothing to separate. To cut it in two, use Split body.</PanelNote>}
      {(!part || (pieces ?? 2) > 1) && !error && (
        <PanelNote>
          Each piece that touches no other becomes a body of its own, named after this one. The biggest keeps the name. For specks you do not want, use Remove
          loose bits in Check geometry first.
        </PanelNote>
      )}
    </FeaturePanel>
  );
}
