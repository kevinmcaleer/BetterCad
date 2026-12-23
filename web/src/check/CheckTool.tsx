import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { Button, FeaturePanel, FeatureRow, PanelNote } from "@bettercad/ui";
import type { MeshProblemGroup } from "@bettercad/kernel/check";
import type { GeometryReport } from "@bettercad/kernel";
import { addFinish, newId, type ModelDoc, type Part } from "../state/document";
import type { KernelView } from "../kernel/useKernel";
import type { View3DHandle } from "../viewport/View3D";
import type { Material } from "three";
import { readPalette } from "../viewport/colours";
import { normalsMaterial } from "./normalsMaterial";
import { CheckOverlay } from "./overlay";
import { answers, CHECKED, PROBLEMS, tidiedNote, UNSEWN } from "./problems";

export interface CheckToolProps {
  doc: ModelDoc;
  at: number;
  parts: Part[];
  /** The body picked when the tool opened, if one was. */
  first: string | null;
  call: KernelView["call"];
  view: RefObject<View3DHandle>;
  /** Records a repair as a timeline step. Without it the card only reports. */
  record?: (fn: (d: ModelDoc, at: number | undefined) => ModelDoc, label: string) => void;
  /** Hands the view a material to draw every body with (the normals view, #862); null takes it off. */
  onSkin?: (skin: Material | null) => void;
  onHelp: (help: string | null) => void;
  onClose: () => void;
}

/**
 * Check geometry (#861): says what is wrong with a body's skin, draws each problem on the model, and steps the view
 * through them. It changes nothing. Loaded the first time it is opened; the checks themselves run in the kernel worker.
 */
export function CheckTool({ doc, at, parts, first, call, view, record, onSkin, onHelp, onClose }: CheckToolProps) {
  // The normals view: every body drawn by which way its faces point, for as long as it is switched on.
  const [normals, setNormals] = useState(false);
  useEffect(() => {
    if (!normals || !onSkin) return;
    const p = readPalette();
    const m = normalsMaterial({ outside: p["part-fill"], inside: p.danger, line: p.ink });
    onSkin(m);
    return () => {
      onSkin(null);
      m.dispose();
    };
  }, [normals, onSkin]);
  const [body, setBody] = useState<string | null>(first);
  const [report, setReport] = useState<GeometryReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** The problem being looked at, and which of its places. */
  const [look, setLook] = useState<{ kind: string; at: number } | null>(null);
  const part = parts.find((p) => p.id === body) ?? null;
  const name = part?.name ?? null;

  // The body goes away (undo, delete): ask again.
  useEffect(() => {
    if (body && !part) setBody(null);
  }, [body, part]);

  // Click a body to check it.
  useEffect(() => {
    const eng = view.current?.engine();
    if (!eng) return;
    eng.setInput({
      move: (p, _m, pressed) => {
        if (!pressed) eng.showHover(eng.pick(p.x, p.y, "body"));
      },
      down: (p) => {
        const hit = eng.pick(p.x, p.y, "body");
        if (!hit) return false;
        setBody(hit.body);
        return true;
      },
      leave: () => eng.showHover(null),
    });
    return () => {
      eng.setInput(null);
      eng.showHover(null);
    };
  }, [view]);

  // Check it, and again whenever the model changes.
  useEffect(() => {
    setReport(null);
    setError(null);
    setLook(null);
    if (!body) return;
    const c = call("check", { doc, upTo: at, body });
    if (!c) return setError("The modeller is still loading. Try again in a moment.");
    let live = true;
    c.then(
      (r) => live && setReport(r),
      (e: unknown) => live && setError(e instanceof Error ? e.message : "The body could not be checked."),
    );
    return () => {
      live = false;
      c.cancel();
    };
  }, [call, doc, at, body]);

  const lit = useMemo<MeshProblemGroup | null>(() => {
    if (!report || !look) return null;
    return report.problems.find((p) => p.kind === look.kind)?.groups[look.at] ?? null;
  }, [report, look]);

  const overlay = useRef<CheckOverlay | null>(null);
  useEffect(() => {
    const eng = view.current?.engine();
    if (!eng) return;
    const o = new CheckOverlay(eng);
    overlay.current = o;
    return () => {
      o.dispose();
      overlay.current = null;
    };
  }, [view]);
  useEffect(() => overlay.current?.show(report?.problems ?? [], lit), [report, lit]);

  const found = report?.problems.length ?? 0;
  // Pieces that are not loose bits or hollows: more than one in a closed mesh may be parts that run through each other.
  const pieces = report ? report.shells - report.hollows - (report.problems.find((p) => p.kind === "loose")?.count ?? 0) : 0;
  const holes = report?.problems.find((p) => p.kind === "hole")?.count ?? 0;
  const loose = report?.problems.find((p) => p.kind === "loose")?.count ?? 0;
  // Weld works on a mesh: an import, or a body after Tessellate.
  const checked = parts.find((p) => p.id === body);
  const isMesh = !!checked && !checked.copy && (!!checked.imported?.mesh || !!checked.ops?.some((o) => o.op === "tessellate"));
  useEffect(() => {
    onHelp(
      !body
        ? "Click a body to check it."
        : !report
          ? null
          : found
            ? "Click a problem to look at it; click it again for the next place. Click another body to check that."
            : "Click another body to check that.",
    );
  }, [body, report, found, onHelp]);
  useEffect(() => () => onHelp(null), [onHelp]);

  /** Looks at a problem: its first place, then the next each time. */
  const show = (kind: string, groups: MeshProblemGroup[]) => {
    const next = look?.kind === kind ? (look.at + 1) % groups.length : 0;
    setLook({ kind, at: next });
    const { min, max } = groups[next]!.box;
    // Room round it, so a single corner or a flat rim still fills the view sensibly.
    const pad = Math.max(1, 0.25 * Math.hypot(max[0] - min[0], max[1] - min[1], max[2] - min[2]));
    view.current?.engine()?.fitBox([min[0] - pad, min[1] - pad, min[2] - pad], [max[0] + pad, max[1] + pad, max[2] + pad]);
  };

  return (
    <FeaturePanel title="Check geometry" icon="checkGeometry" className="bc-check" cancel={{ label: "Close", title: "Put the check away", onClick: onClose }}>
      <FeatureRow label="Body">
        <span>{name ?? "Click a body"}</span>
      </FeatureRow>
      {onSkin && (
        <FeatureRow label="Normals">
          <Button
            label={normals ? "Hide" : "Show"}
            title="Draw every face by which way it points: its outside plain, its inside hatched. A hatched face among plain ones points the wrong way"
            on={normals}
            onClick={() => setNormals((v) => !v)}
          />
        </FeatureRow>
      )}
      {error && <PanelNote tone="error">{error}</PanelNote>}
      {body && !report && !error && <PanelNote live>Checking {name}. A big mesh takes a few seconds.</PanelNote>}
      {report && (
        <>
          {answers(report).map((a) => (
            <FeatureRow key={a.label} label={a.label}>
              <span className={a.ok ? "bc-check-ok" : "bc-check-no"} title={a.title}>
                {a.text}
              </span>
            </FeatureRow>
          ))}
          {found === 0 && report.unsewn ? null : found === 0 ? (
            <PanelNote live>
              Nothing wrong found. Checked {report.triangles.toLocaleString("en-GB")} triangles for {CHECKED}.
            </PanelNote>
          ) : (
            <>
              <PanelNote live>{found === 1 ? "1 kind of problem found." : `${found} kinds of problem found.`} Each is drawn on the model.</PanelNote>
              <ul className="bc-check-list" aria-label="Problems found">
                {report.problems.map((p) => {
                  const on = look?.kind === p.kind;
                  const many = p.groups.length > 1;
                  return (
                    <li key={p.kind} className={on ? "bc-on" : undefined}>
                      <button
                        type="button"
                        aria-pressed={on}
                        title={`${PROBLEMS[p.kind].term}. Click to look${many ? "; click again for the next place" : ""}`}
                        onClick={() => show(p.kind, p.groups)}
                      >
                        <strong>
                          {PROBLEMS[p.kind].name(p.count)}
                          {on && many ? `, place ${look.at + 1} of ${p.groups.length}` : ""}
                        </strong>
                        <span>{PROBLEMS[p.kind].why}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
              {record && body && (holes > 0 || loose > 0) && (
                <FeatureRow label="Repair">
                  {loose > 0 && (
                    <Button
                      label="Remove loose bits"
                      title={`Take away ${loose === 1 ? "the loose bit" : `all ${loose} loose bits`} as a timeline step. Undo takes it back`}
                      onClick={() => record((d, i) => addFinish(d, { type: "removeLoose", part: body, refs: [], size: 0 }, newId("f"), i), "Remove loose bits")}
                    />
                  )}
                  {holes > 0 && isMesh && (
                    <Button
                      label="Weld seams"
                      title="Join corners within 0.01 mm of each other as a timeline step, for edges that almost meet. Undo takes it back"
                      onClick={() => record((d, i) => addFinish(d, { type: "weld", part: body, refs: [], size: 0.01 }, newId("f"), i), "Weld")}
                    />
                  )}
                  {holes > 0 && (
                    <Button
                      label="Close holes"
                      title={`Fill ${holes === 1 ? "the hole" : `all ${holes} holes`} as a timeline step. Undo takes it back`}
                      onClick={() => record((d, i) => addFinish(d, { type: "closeHoles", part: body, refs: [], size: 0 }, newId("f"), i), "Close holes")}
                    />
                  )}
                </FeatureRow>
              )}
            </>
          )}
          {record && body && checked?.imported?.skin && report.closed && pieces > 1 && (
            <>
              <PanelNote>
                {name} is {pieces} separate pieces in one body. Where they run into each other, Join pieces makes them one solid; a piece inside another is left
                as it is.
              </PanelNote>
              <FeatureRow label="Pieces">
                <Button
                  label="Join pieces"
                  title="Make one skin of the pieces that run into each other, as a timeline step. Undo takes it back"
                  onClick={() => record((d, i) => addFinish(d, { type: "joinPieces", part: body, refs: [], size: 0 }, newId("f"), i), "Join pieces")}
                />
              </FeatureRow>
            </>
          )}
          {report.unsewn && <PanelNote tone="error">{UNSEWN}</PanelNote>}
          {report.tidied && <PanelNote>{tidiedNote(report.tidied)}</PanelNote>}
        </>
      )}
    </FeaturePanel>
  );
}
