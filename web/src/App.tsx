import { Suspense, lazy, useEffect, useRef, useState } from "react";
import { kernelStatus } from "@bettercad/kernel";
import { solverStatus } from "@bettercad/sketch";
import { Editor } from "./editor/Editor";
import { AccountProvider, useAccount } from "./cloud/account";
import { useRoute, type Route } from "./cloud/route";
import { pageOf, ping } from "./cloud/ping";
import { useTheme } from "./state/useTheme";
import { renamedTheme, type ThemeSetting } from "./state/theme";
import { UpdateBanner } from "./pwa/UpdateBanner";

/** The component gallery ships in development and in preview builds (VITE_GALLERY=1), never in the release image. */
export const GALLERY_ON = !!(import.meta.env.DEV || import.meta.env.VITE_GALLERY);
const Gallery = GALLERY_ON ? lazy(() => import("./gallery/Gallery").then((m) => ({ default: m.Gallery }))) : null;

// The account pages and the library load in their own chunk (#97), so the editor's first paint doesn't wait for them.
const pages = () => import("./pages/lazy");
const SignInPage = lazy(() => pages().then((m) => ({ default: m.SignInPage })));
const SignUpPage = lazy(() => pages().then((m) => ({ default: m.SignUpPage })));
const AccountPage = lazy(() => pages().then((m) => ({ default: m.AccountPage })));
const Library = lazy(() => pages().then((m) => ({ default: m.Library })));
const PrivacyPage = lazy(() => pages().then((m) => ({ default: m.PrivacyPage })));
const TermsPage = lazy(() => pages().then((m) => ({ default: m.TermsPage })));
const AdminPage = lazy(() => pages().then((m) => ({ default: m.AdminPage })));

// Proves the workspace packages resolve; the kernel and solver arrive in epics #4 and #5.
export const ENGINES = [kernelStatus(), solverStatus()];

const THEMES: readonly string[] = ["system", "light", "dark", "holoroom"];

/** The theme follows the account (#88): its choice applies on sign-in, and a change is saved to it. */
function ThemeSync() {
  const { api, account, setAccount } = useAccount();
  const { theme, setTheme } = useTheme();
  const synced = useRef<number | null>(null);
  useEffect(() => {
    if (!account) {
      synced.current = null;
      return;
    }
    if (synced.current !== account.id) {
      synced.current = account.id;
      const saved = renamedTheme(account.theme);
      if (saved && THEMES.includes(saved)) {
        if (saved !== theme) setTheme(saved as ThemeSetting);
        return;
      }
    }
    if (account.theme !== theme) api.updateMe({ theme }).then(setAccount, () => undefined);
  }, [account, theme, api, setAccount, setTheme]);
  return null;
}

function page(route: Route) {
  switch (route.page) {
    case "signin":
      return <SignInPage next={route.next} />;
    case "signup":
      return <SignUpPage next={route.next} />;
    case "account":
      return <AccountPage />;
    case "library":
      return <Library bin={route.bin} folder={route.folder} project={route.project} />;
    case "privacy":
      return <PrivacyPage />;
    case "terms":
      return <TermsPage />;
    case "admin":
      return <AdminPage />;
    default:
      return null;
  }
}

/**
 * Hash routes keep the app working from any static host: "#/" is the editor, "#/edit/<id>" a saved model, and the
 * account pages sit over it. The editor stays mounted under a page, so nothing open is lost going to the library.
 */
export function App() {
  const route = useRoute();
  // Jigsaw (#1085) is the same editor behind its own front door. Opening a model moves the address on, so it stays
  // Jigsaw until you choose Open in BetterCad.
  const [jigsaw, setJigsaw] = useState(false);
  const atJigsaw = route.page === "editor" && !!route.jigsaw;
  useEffect(() => {
    if (atJigsaw) setJigsaw(true);
  }, [atJigsaw]);
  const pageKey = pageOf(route);
  // Page counts (#111): once per page per session, and nothing about who.
  useEffect(() => {
    ping(route);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pageKey]);
  if (Gallery && route.page === "gallery") {
    return (
      <Suspense fallback={null}>
        <Gallery />
      </Suspense>
    );
  }
  const over = page(route);
  return (
    <AccountProvider>
      <ThemeSync />
      <UpdateBanner />
      <Suspense fallback={null}>{over}</Suspense>
      <div className="bc-editor-host" style={over ? { display: "none" } : undefined}>
        <Editor
          active={!over}
          model={route.page === "editor" ? route.model : undefined}
          sample={route.page === "editor" ? route.sample : undefined}
          robot={route.page === "editor" && !!route.robot}
          share={route.page === "view" ? route.token : undefined}
          inspect={route.page === "inspect" ? route.model : undefined}
          frame={route.page === "view" && !!route.frame}
          jigsaw={jigsaw || atJigsaw}
          onLeaveJigsaw={() => {
            setJigsaw(false);
            window.location.hash = "#/";
          }}
        />
      </div>
    </AccountProvider>
  );
}
