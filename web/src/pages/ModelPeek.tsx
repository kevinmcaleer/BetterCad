import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { Button, Icon, cx } from "@bettercad/ui";
import { serverTime, type Api, type ModelSummary } from "../cloud/api";
import { ago } from "../files/autosave";
import { formatBytes } from "../export/format";
import "./peek.css";

/**
 * A model card's peek in My models: rest the pointer on a card for a moment, or pick Preview from its menu, and it
 * grows into this preview: the model and its render film strip, what's in it (components, steps, joints), and Open and
 * Share. The pattern is the Snakie parts catalogue's (grid, peek, full page). Moving away or Esc puts it back.
 *
 * Without an anchor (a touch screen, or a narrow window) it is a bottom sheet. Lazy: only a peek loads it.
 */

/** What the server reads from a model when it's saved (server/bettercad/facts.py). */
export interface ModelFacts {
  components: { id: string; name: string; parent?: string; inserted?: boolean }[];
  component_count: number;
  steps: number;
  sketches: number;
  joints: number;
  params: number;
  drawings: number;
  electronics: number;
}

export interface PeekData extends ModelSummary {
  facts: ModelFacts;
  renders: { shot: string; name: string; url: string }[];
  versions: number;
  size: number;
  shared: string | null;
}

export const peekOf = (api: Api, id: string) => api.call<PeekData>("GET", `models/${encodeURIComponent(id)}/peek`);

export interface Anchor {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface ModelPeekProps {
  api: Api;
  model: ModelSummary;
  /** The card it grows out of, in viewport pixels. None ⇒ the bottom-sheet form. */
  anchor: Anchor | null;
  onOpen: () => void;
  onShare: () => void;
  onClose: () => void;
  /** Keep the peek open while the pointer is over it. */
  onPointerEnter?: (e: ReactPointerEvent) => void;
  onPointerLeave?: (e: ReactPointerEvent) => void;
}

/** The narrowest a floating peek is; it grows a little wider than its card, up to PEEK_MAX. */
export const PEEK_WIDTH = 360;
const PEEK_MAX = 480;
/** Components listed before "and N more". */
export const PEEK_COMPONENTS = 8;

/** "3 components", "1 joint". */
const many = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;

/** Components in browser order, each with how deep it sits, children under their parent. */
export function componentRows(cs: ModelFacts["components"]): { id: string; name: string; depth: number; inserted?: boolean }[] {
  const kids = new Map<string | undefined, ModelFacts["components"]>();
  for (const c of cs) kids.set(c.parent, [...(kids.get(c.parent) ?? []), c]);
  const rows: { id: string; name: string; depth: number; inserted?: boolean }[] = [];
  const seen = new Set<string>();
  const walk = (parent: string | undefined, depth: number) => {
    for (const c of kids.get(parent) ?? []) {
      if (seen.has(c.id)) continue;
      seen.add(c.id);
      rows.push({ id: c.id, name: c.name, depth, ...(c.inserted ? { inserted: true } : {}) });
      walk(c.id, depth + 1);
    }
  };
  walk(undefined, 0);
  // A loop of parents never reaches the top: list those last, at the top level.
  for (const c of cs) if (!seen.has(c.id)) rows.push({ id: c.id, name: c.name, depth: 0, ...(c.inserted ? { inserted: true } : {}) });
  return rows;
}

/** The facts worth a chip: only the ones the model has. */
export function factChips(f: ModelFacts): string[] {
  return [
    f.component_count ? many(f.component_count, "component") : "",
    f.steps ? many(f.steps, "step") : "",
    f.sketches ? many(f.sketches, "sketch", "sketches") : "",
    f.joints ? many(f.joints, "joint") : "",
    f.params ? many(f.params, "parameter") : "",
    f.drawings ? many(f.drawings, "drawing") : "",
    f.electronics ? many(f.electronics, "electronic part") : "",
  ].filter(Boolean);
}

export function ModelPeek(p: ModelPeekProps) {
  const { api, model, anchor } = p;
  const sheet = !anchor;
  const ref = useRef<HTMLDivElement>(null);
  const [data, setData] = useState<PeekData | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Which picture the stage shows: the model's own (null) or a render.
  const [shown, setShown] = useState<string | null>(null);

  useEffect(() => {
    let gone = false;
    peekOf(api, model.id).then(
      (d) => !gone && setData(d),
      (e: Error) => !gone && setError(e.message),
    );
    return () => {
      gone = true;
    };
  }, [api, model.id]);

  // Centred over the card, then kept inside the window once its real height is known.
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const width = anchor ? Math.min(Math.max(PEEK_WIDTH, Math.round(anchor.width * 1.12)), PEEK_MAX, window.innerWidth - 24) : 0;
  useLayoutEffect(() => {
    if (!anchor) return;
    const h = ref.current?.offsetHeight ?? 480;
    const w = window.innerWidth;
    const left = Math.min(Math.max(anchor.left + anchor.width / 2 - width / 2, 12), Math.max(12, w - width - 12));
    const top = Math.min(Math.max(anchor.top - 16, 12), Math.max(12, window.innerHeight - h - 12));
    setPos({ left, top });
  }, [anchor, data, width]);

  const thumb = model.thumbnail ? api.url(model.thumbnail) : null;
  const render = data?.renders.find((r) => r.shot === shown);
  const picture = render ? api.url(render.url) : thumb;
  const rows = data ? componentRows(data.facts.components) : [];
  const more = data ? data.facts.component_count - Math.min(rows.length, PEEK_COMPONENTS) : 0;
  const chips = data ? factChips(data.facts) : [];

  return (
    <>
      {sheet && <div className="bc-peek-scrim" onClick={p.onClose} aria-hidden />}
      <div
        ref={ref}
        className={cx("bc-peek", sheet && "bc-peek-sheet")}
        role="dialog"
        aria-label={`${model.name} preview`}
        style={sheet ? undefined : { left: pos?.left ?? -9999, top: pos?.top ?? 0, width }}
        onPointerEnter={p.onPointerEnter}
        onPointerLeave={p.onPointerLeave}
      >
        {sheet && <button type="button" className="bc-peek-grip" onClick={p.onClose} aria-label="Close the preview" />}
        <div className="bc-peek-stage">
          {picture ? <img src={picture} alt={render ? `${render.name} render of ${model.name}` : `${model.name}`} /> : <Icon name="cube" size={48} />}
        </div>
        {data && data.renders.length > 0 && (
          <div className="bc-peek-strip" role="group" aria-label="Renders">
            <button
              type="button"
              className={cx("bc-peek-tile", shown === null && "bc-on")}
              aria-pressed={shown === null}
              aria-label="The model"
              title="The model"
              onClick={() => setShown(null)}
            >
              {thumb ? <img src={thumb} alt="" /> : <Icon name="cube" size={16} />}
            </button>
            {data.renders.map((r) => (
              <button
                key={r.shot}
                type="button"
                className={cx("bc-peek-tile", shown === r.shot && "bc-on")}
                aria-pressed={shown === r.shot}
                aria-label={r.name}
                title={r.name}
                onClick={() => setShown(r.shot)}
              >
                <img src={api.url(r.url)} alt="" loading="lazy" />
              </button>
            ))}
          </div>
        )}
        <div className="bc-peek-body">
          <h3 className="bc-peek-name">{model.name}</h3>
          <p className="bc-peek-meta">
            {`Saved ${ago(Date.now() - serverTime(model.modified))}`}
            {data && ` · ${many(data.versions, "version")} · ${formatBytes(data.size)}`}
          </p>
          <p className="bc-peek-meta">
            {`Made ${new Date(serverTime(model.created)).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" })}`}
            {data?.shared && (
              <span className="bc-peek-shared">
                <Icon name="link" size={12} /> Shared by link
              </span>
            )}
          </p>
          {error ? (
            <p className="bc-page-error" role="alert">
              {error}
            </p>
          ) : !data ? (
            <p className="bc-peek-meta" aria-live="polite">
              Looking inside…
            </p>
          ) : (
            <>
              {chips.length > 0 ? (
                <ul className="bc-peek-facts" aria-label="What's in it">
                  {chips.map((c) => (
                    <li key={c} className="bc-peek-fact">
                      {c}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="bc-peek-meta">Nothing in it yet.</p>
              )}
              <h4 className="bc-peek-h">Components</h4>
              {rows.length ? (
                <ul className="bc-peek-comps" aria-label="Components">
                  {rows.slice(0, PEEK_COMPONENTS).map((c) => (
                    <li key={c.id} className="bc-peek-comp" style={{ paddingInlineStart: `calc(${c.depth} * var(--bc-space-5))` }}>
                      <Icon name={c.inserted ? "link" : "component"} size={14} />
                      <span className="bc-peek-comp-name">{c.name}</span>
                      {c.inserted && <span className="bc-peek-tag">Inserted</span>}
                    </li>
                  ))}
                  {more > 0 && <li className="bc-peek-more">{`and ${more} more`}</li>}
                </ul>
              ) : (
                <p className="bc-peek-meta">None yet. Everything sits in the model itself.</p>
              )}
            </>
          )}
          <div className="bc-peek-acts">
            <Button variant="primary" icon="folder" label="Open" onClick={p.onOpen} />
            <Button variant="secondary" icon="share" label="Share" title="Make a view-only link" onClick={p.onShare} />
          </div>
          <p className="bc-peek-hint">{sheet ? "Tap outside to close" : "Move away or press Esc to close"}</p>
        </div>
      </div>
    </>
  );
}
