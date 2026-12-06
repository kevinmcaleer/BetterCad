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
  /** The newest large render of the model, sharp across the window; null until a save renders one. */
  picture?: string | null;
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

/** A floating peek spans the window, this far in from each side, with the picture beside the details. */
export const PEEK_MARGIN = 24;
/** Components listed before "and N more": the sheet has room for fewer than the wide peek's columns. */
export const PEEK_COMPONENTS = { sheet: 8, wide: 24 };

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

  // As wide as the window, level with the card, then kept inside the window once its real height is known.
  const [top, setTop] = useState<number | null>(null);
  useLayoutEffect(() => {
    if (!anchor) return;
    const h = ref.current?.offsetHeight ?? 480;
    setTop(Math.min(Math.max(anchor.top - 16, PEEK_MARGIN / 2), Math.max(PEEK_MARGIN / 2, window.innerHeight - h - PEEK_MARGIN / 2)));
  }, [anchor, data]);
  const shownRows = sheet ? PEEK_COMPONENTS.sheet : PEEK_COMPONENTS.wide;

  const thumb = model.thumbnail ? api.url(model.thumbnail) : null;
  const render = data?.renders.find((r) => r.shot === shown);
  // The large render when there is one; the small thumbnail stretched only until the next save renders it.
  const own = data?.picture ? api.url(data.picture) : thumb;
  const picture = render ? api.url(render.url) : own;
  const rows = data ? componentRows(data.facts.components) : [];
  const more = data ? data.facts.component_count - Math.min(rows.length, shownRows) : 0;
  const chips = data ? factChips(data.facts) : [];

  return (
    <>
      {sheet && <div className="bc-peek-scrim" onClick={p.onClose} aria-hidden />}
      <div
        ref={ref}
        className={cx("bc-peek", sheet ? "bc-peek-sheet" : "bc-peek-wide")}
        role="dialog"
        aria-label={`${model.name} preview`}
        style={sheet ? undefined : { left: PEEK_MARGIN, right: PEEK_MARGIN, top: top ?? -9999 }}
        onPointerEnter={p.onPointerEnter}
        onPointerLeave={p.onPointerLeave}
      >
        {sheet && <button type="button" className="bc-peek-grip" onClick={p.onClose} aria-hidden tabIndex={-1} />}
        <Button className="bc-peek-close" icon="close" title="Close (Esc)" aria-label="Close the preview" onClick={p.onClose} />
        <div className="bc-peek-media">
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
        </div>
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
                <ul className={cx("bc-peek-comps", rows.length > 12 && "bc-peek-comps-cols")} aria-label="Components">
                  {rows.slice(0, shownRows).map((c) => (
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
        </div>
      </div>
    </>
  );
}
