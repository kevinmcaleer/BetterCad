import { useCallback, useEffect, useState } from "react";

/** Set when you untick "Show when BetterCad opens": the welcome card stops showing on its own. Help → Welcome still opens it. */
export const WELCOME_KEY = "bettercad.welcome.off";

/** How long the model must stay empty before the card shows, so opening a saved model or a link never flashes it. */
export const WELCOME_DELAY_MS = 400;

export function welcomeOff(): boolean {
  try {
    return localStorage.getItem(WELCOME_KEY) === "1";
  } catch {
    return false;
  }
}

function saveOff(off: boolean) {
  try {
    if (off) localStorage.setItem(WELCOME_KEY, "1");
    else localStorage.removeItem(WELCOME_KEY);
  } catch {
    /* storage blocked: the choice lasts until you reload */
  }
}

/**
 * The welcome card: starting points, community projects and What's new in one card over the empty view. It shows each
 * time BetterCad opens on an empty model, until you untick "Show when BetterCad opens". Closing it keeps it away until
 * the model has had a step and is empty again (a new model). Help → Welcome opens it any time. The shell holds only
 * this hook; the card loads in its own chunk.
 *
 * `empty`: the model has no steps and nothing else (a share link, a sketch) is using the view.
 * `hasSteps`: the model has steps, which lets the card come back for the next new model.
 */
export function useWelcome(empty: boolean, hasSteps: boolean, delay = WELCOME_DELAY_MS) {
  // Unticking the box takes effect next time BetterCad opens, so the card doesn't vanish under your pointer.
  const [startOff] = useState(welcomeOff);
  const [off, setOffState] = useState(startOff);
  const [closed, setClosed] = useState(false);
  const [ready, setReady] = useState(false);
  const [asked, setAsked] = useState(false);

  useEffect(() => {
    if (!empty) {
      setReady(false);
      return;
    }
    const t = setTimeout(() => setReady(true), delay);
    return () => clearTimeout(t);
  }, [empty, delay]);

  useEffect(() => {
    if (hasSteps) setClosed(false);
  }, [hasSteps]);

  const open = asked || (ready && empty && !startOff && !closed);

  const close = useCallback(() => {
    setAsked(false);
    setClosed(true);
  }, []);
  const show = useCallback(() => setAsked(true), []);
  const setOff = useCallback((v: boolean) => {
    saveOff(v);
    setOffState(v);
  }, []);

  return {
    open,
    /** Opened from Help, so it shows over a model too. */
    asked,
    /** "Show when BetterCad opens" is unticked. */
    off,
    /** It was off when BetterCad opened, so the plain empty-state card shows instead. */
    startOff,
    /** You closed it this time: the plain empty-state card stays away too. */
    closed,
    close,
    show,
    setOff,
  };
}
