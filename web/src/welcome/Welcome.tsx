import { Fragment, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { ESC, Icon, IconButton, useEscape, type IconName } from "@bettercad/ui";
import type { Api, CommunityProject } from "../cloud/api";
import { ago } from "../files/autosave";
import type { Recent } from "../files/fileStore";
import { MORE_SAMPLES, SAMPLE_LIST, sampleThumb } from "../samples/samples";
import { NOTES, blocks, spans, type ReleaseNote } from "../whatsnew/notes";
import "./welcome.css";

/**
 * The welcome card: starting points, community projects and What's new in one card over the empty view. It takes the
 * place of the empty-state card, the alpha notice and the What's new card on a first visit, so a beginner meets one
 * card with one clear first step ("Make your first part") rather than four. See useWelcome for when it shows.
 */
export interface WelcomeProps {
  onShape: () => void;
  onSketch: () => void;
  onOpen: () => void;
  /** Describe it with AI: opens Ask AI. */
  onDescribe?: () => void;
  /** Build a circuit board: opens Electronics on the guided path. */
  onBoard?: () => void;
  onSample: (id: string) => void;
  /** Starts the first-run tour, which makes a part from sketch to STL. */
  onTour: () => void;
  onClose: () => void;
  /** Help → What's new. */
  onAllUpdates: () => void;
  /** The My models page. */
  onMyModels: () => void;
  /** Files opened from disk lately, newest first. */
  recent: readonly Recent[];
  onOpenRecent: (id: string) => void;
  /** Signed in: the account's models join the recent row. */
  api: Api | null;
  signedIn: boolean;
  onOpenCloud: (id: string) => void;
  /** Opens a community project's share link. */
  onOpenShared: (token: string) => void;
  /** Release notes you haven't seen. */
  fresh: readonly string[];
  /** "Show when BetterCad opens" is unticked. */
  off: boolean;
  onOff: (off: boolean) => void;
  /** The stage BetterCad is in, shown in the foot. */
  stage: "alpha" | "beta";
  /** Banners to show above the card (Recover your last model). */
  notice?: ReactNode;
}

/** A model to pick up: a recent file or a model saved to the account. */
interface Pick {
  key: string;
  name: string;
  thumb?: string;
  when: number;
  open: () => void;
}

const STAGE_WORDS: Record<WelcomeProps["stage"], string> = {
  alpha: "BetterCad is in alpha: it's still in active development, so save your work to a file now and then.",
  beta: "BetterCad is in beta: tell us what breaks with Help, Report a problem.",
};

const START: { id: "onShape" | "onSketch" | "onOpen"; icon: IconName; label: string }[] = [
  { id: "onShape", icon: "shapes", label: "Add a shape" },
  { id: "onSketch", icon: "sketch", label: "Sketch" },
  { id: "onOpen", icon: "folder", label: "Open a file" },
];

export function Welcome(p: WelcomeProps) {
  const title = useId();
  useEscape(true, p.onClose, ESC.overlay);
  const picks = usePicks(p);
  const community = useCommunity(p.api);
  const returning = picks.length > 0;

  return (
    <div className="bc-welcome-host">
      {p.notice}
      <section className="bc-welcome" role="dialog" aria-labelledby={title}>
        <header className="bc-welcome-head">
          <span className="bc-welcome-logo" aria-hidden="true">
            <Icon name="cube" size={22} />
          </span>
          <div className="bc-welcome-heading">
            <h2 id={title}>{returning ? "Welcome back" : "Welcome to BetterCad"}</h2>
            <p>{returning ? "Carry on, start something new, or see what others made." : "Design robot parts and print them. Free, in your browser."}</p>
          </div>
          <IconButton icon="close" title="Close (Esc)" className="bc-welcome-close" onClick={p.onClose} />
        </header>

        <div className="bc-welcome-body">
          <section className="bc-welcome-col bc-welcome-start" aria-label="Start something new">
            <h3 className="bc-welcome-sub">Start something new</h3>
            <div className="bc-welcome-new">
              {START.map((a) => (
                <button key={a.id} type="button" className="bc-welcome-new-btn" onClick={p[a.id]}>
                  <Icon name={a.icon} size={24} />
                  <span>{a.label}</span>
                </button>
              ))}
              {p.onBoard && (
                <button type="button" className="bc-welcome-new-btn" onClick={p.onBoard}>
                  <Icon name="pcb" size={24} />
                  <span>Build a circuit board</span>
                </button>
              )}
              {p.onDescribe && (
                <button type="button" className="bc-welcome-new-btn bc-welcome-describe" onClick={p.onDescribe}>
                  <Icon name="sparkle" size={20} />
                  <span>Describe it with AI</span>
                </button>
              )}
            </div>
            <p className="bc-welcome-drop">or drop an STL, STEP or .bcad file here</p>

            {returning ? (
              <>
                <h3 className="bc-welcome-sub">
                  <Icon name="history" size={14} />
                  Pick up where you left off
                  <button type="button" className="bc-welcome-more" onClick={p.onMyModels}>
                    My models
                    <Icon name="chevron" size={14} />
                  </button>
                </h3>
                <ul className="bc-welcome-tiles">
                  {picks.map((m) => (
                    <li key={m.key}>
                      <button type="button" className="bc-welcome-tile" onClick={m.open} aria-label={`Open ${m.name}`}>
                        <Thumb src={m.thumb} />
                        <span className="bc-welcome-tile-name">{m.name}</span>
                        <span className="bc-welcome-tile-note">{ago(Date.now() - m.when)}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </>
            ) : (
              <>
                <button type="button" className="bc-welcome-lesson" onClick={p.onTour}>
                  <span className="bc-welcome-lesson-icon" aria-hidden="true">
                    <Icon name="play" size={16} />
                  </span>
                  <span className="bc-welcome-lesson-text">
                    <span className="bc-welcome-lesson-title">Make your first part</span>
                    <span className="bc-welcome-lesson-note">Sketch, extrude and round a block, then save an STL to print, in about 5 minutes</span>
                  </span>
                  <Icon name="chevron" size={18} />
                </button>
                <h3 className="bc-welcome-sub">Or open a sample and pull it apart</h3>
                <ul className="bc-welcome-tiles">
                  {SAMPLE_LIST.map((s) => (
                    <li key={s.id}>
                      <button type="button" className="bc-welcome-tile" onClick={() => p.onSample(s.id)} aria-label={`Open the ${s.name.toLowerCase()} sample`}>
                        <Thumb src={sampleThumb(s.id)} />
                        <span className="bc-welcome-tile-name">{s.name}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </section>

          <section className="bc-welcome-col bc-welcome-community" aria-label={community.length ? "From the community" : "More to explore"}>
            <h3 className="bc-welcome-sub">{community.length ? "From the community" : "More to explore"}</h3>
            <ul className="bc-welcome-projects">
              {community.length
                ? community.map((c) => (
                    <li key={c.id}>
                      <button type="button" className="bc-welcome-project" onClick={() => p.onOpenShared(c.token)} aria-label={`Open ${c.name} by ${c.maker}`}>
                        <Thumb src={c.thumbnail && p.api ? p.api.url(c.thumbnail) : undefined} />
                        <span className="bc-welcome-project-name">{c.name}</span>
                        <span className="bc-welcome-project-note">by {c.maker}</span>
                      </button>
                    </li>
                  ))
                : MORE_SAMPLES.slice(0, 4).map((s) => (
                    <li key={s.id}>
                      <button
                        type="button"
                        className="bc-welcome-project"
                        onClick={() => p.onSample(s.id)}
                        aria-label={`Open the ${s.name.toLowerCase()} sample`}
                      >
                        <Thumb src={sampleThumb(s.id)} />
                        <span className="bc-welcome-project-name">{s.name}</span>
                        <span className="bc-welcome-project-note">{s.blurb}</span>
                      </button>
                    </li>
                  ))}
            </ul>
          </section>

          <section className="bc-welcome-col bc-welcome-news" aria-label="What's new">
            <h3 className="bc-welcome-sub">
              <Icon name="sparkle" size={14} />
              What's new
              <button type="button" className="bc-welcome-more" onClick={p.onAllUpdates}>
                All updates
                <Icon name="chevron" size={14} />
              </button>
            </h3>
            <ul className="bc-welcome-notes">
              {NOTES.slice(0, 4).map((n) => (
                <NoteLine key={n.id} note={n} fresh={p.fresh.includes(n.id)} />
              ))}
            </ul>
          </section>
        </div>

        <footer className="bc-welcome-foot">
          <span className="bc-welcome-stage">
            <span className="bc-welcome-pill">{p.stage === "alpha" ? "Alpha" : "Beta"}</span>
            <span>{STAGE_WORDS[p.stage]}</span>
          </span>
          <label className="bc-welcome-keep">
            <input type="checkbox" checked={!p.off} onChange={(e) => p.onOff(!e.currentTarget.checked)} />
            Show when BetterCad opens
          </label>
        </footer>
      </section>
    </div>
  );
}

function Thumb({ src }: { src?: string }) {
  const [failed, setFailed] = useState(false);
  return (
    <span className="bc-welcome-thumb">
      {src && !failed ? <img src={src} alt="" loading="lazy" onError={() => setFailed(true)} /> : <Icon name="cube" size={28} />}
    </span>
  );
}

/** "5 Dec": the day a note was merged. */
export function shortDay(date: string): string {
  const [, m, d] = date.split("-").map(Number);
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return `${d} ${months[(m ?? 1) - 1]}`;
}

/** The first paragraph of a note, without its formatting. */
export function summary(note: ReleaseNote): string {
  const first = blocks(note.body)[0];
  const text = !first ? "" : first.kind === "p" ? first.text : (first.items[0] ?? "");
  return spans(text)
    .map((s) => s.text)
    .join("");
}

function NoteLine({ note, fresh }: { note: ReleaseNote; fresh: boolean }) {
  return (
    <li className="bc-welcome-note">
      <span className="bc-welcome-note-day">
        {shortDay(note.date)}
        {fresh && <span className="bc-welcome-fresh">New</span>}
      </span>
      <span className="bc-welcome-note-title">{note.title}</span>
      <span className="bc-welcome-note-body">
        <Fragment>{summary(note)}</Fragment>
      </span>
    </li>
  );
}

/** Recent files and, when signed in, the account's latest models: three, newest first. */
function usePicks(p: WelcomeProps): Pick[] {
  const [cloud, setCloud] = useState<Pick[]>([]);
  const { api, signedIn } = p;
  // The handler can be new each render; the list loads once.
  const openCloud = useRef(p.onOpenCloud);
  openCloud.current = p.onOpenCloud;
  useEffect(() => {
    if (!api || !signedIn) {
      setCloud([]);
      return;
    }
    let gone = false;
    api.list({ sort: "modified", limit: 3 }).then(
      (r) => {
        if (gone) return;
        setCloud(
          r.models.map((m) => ({
            key: `cloud:${m.id}`,
            name: m.name,
            thumb: m.thumbnail ? api.url(m.thumbnail) : undefined,
            when: Date.parse(m.modified),
            open: () => openCloud.current(m.id),
          })),
        );
      },
      () => undefined,
    );
    return () => {
      gone = true;
    };
  }, [api, signedIn]);
  const local: Pick[] = p.recent.map((r) => ({ key: `file:${r.id}`, name: r.name, thumb: r.thumbnail, when: r.date, open: () => p.onOpenRecent(r.id) }));
  return [...cloud, ...local].sort((a, b) => b.when - a.when).slice(0, 3);
}

/** The community projects on the welcome card. None (offline, no server, none picked yet): the column shows more samples. */
function useCommunity(api: Api | null): CommunityProject[] {
  const [list, setList] = useState<CommunityProject[]>([]);
  useEffect(() => {
    if (!api) return;
    let gone = false;
    api.community().then(
      (r) => !gone && setList(r.projects.slice(0, 4)),
      () => undefined,
    );
    return () => {
      gone = true;
    };
  }, [api]);
  return list;
}
