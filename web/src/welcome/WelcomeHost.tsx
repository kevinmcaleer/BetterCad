import type { Api } from "../cloud/api";
import type { Recent } from "../files/fileStore";
import { useEffect, type ReactNode } from "react";
import { Welcome } from "./Welcome";

/**
 * Wires the welcome card to the editor. It lives in the card's own chunk, so its handlers cost the first paint
 * nothing. Picking anything closes the card first; All updates opens What's new in its place.
 */
export interface WelcomeHostProps {
  welcome: { off: boolean; setOff: (off: boolean) => void; close: () => void };
  /** Marks the alpha notice seen: the card's foot says it. */
  stageSeen: () => void;
  files: {
    recent: Recent[];
    openRecent: (id: string) => unknown;
    openCloud: (id: string) => void;
    openSample: (id: string) => void;
    banners: ReactNode;
  };
  tour: () => void;
  whatsNew: { fresh: string[]; show: () => void; dismiss: () => void };
  library: () => void;
  sketch: () => void;
  /** Opens Ask AI. */
  describe?: () => void;
  /** Opens Electronics on the guided Build a board path. */
  board?: () => void;
  open: () => unknown;
  api: Api | null;
  signedIn: boolean;
  stage: "alpha" | "beta";
}

export function WelcomeHost(h: WelcomeHostProps) {
  const { stageSeen } = h;
  useEffect(() => stageSeen(), [stageSeen]);
  // Closing the card marks its notes seen, as dismissing the What's new card does.
  const close = () => {
    h.welcome.close();
    h.whatsNew.dismiss();
  };
  const then =
    <A extends unknown[]>(fn: (...a: A) => unknown) =>
    (...a: A) => {
      close();
      void fn(...a);
    };
  return (
    <Welcome
      onShape={then(h.library)}
      onSketch={then(h.sketch)}
      onOpen={then(h.open)}
      onDescribe={h.describe && then(h.describe)}
      onBoard={h.board && then(h.board)}
      onSample={then(h.files.openSample)}
      onTour={then(h.tour)}
      onClose={close}
      onAllUpdates={() => {
        h.welcome.close();
        h.whatsNew.show();
      }}
      onMyModels={then(() => (window.location.hash = "#/library"))}
      recent={h.files.recent}
      onOpenRecent={then(h.files.openRecent)}
      api={h.api}
      signedIn={h.signedIn}
      onOpenCloud={then(h.files.openCloud)}
      onOpenShared={then((token: string) => (window.location.hash = `#/view/${token}`))}
      fresh={h.whatsNew.fresh}
      off={h.welcome.off}
      onOff={h.welcome.setOff}
      stage={h.stage}
      notice={h.files.banners}
    />
  );
}
