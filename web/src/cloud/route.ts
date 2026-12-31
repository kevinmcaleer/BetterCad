import { useEffect, useState } from "react";

/**
 * Hash routes, so the app runs from any static host: "#/" is the editor, then the pages of epic #9.
 * "#/edit/<id>" opens a saved model in the editor; "#/view/<token>" is a share link; "#/sample/<id>" opens a sample (#99).
 * "#/robot" opens the robot Snakie just sent (robot/handoff.ts).
 * "#/jigsaw" is Jigsaw's front door (#1085): the editor, opened on the Pieces stage with the CAD tabs put away.
 * "#/view/<token>?frame=1" is the share link inside a frame on another page (#508): the model and the view tools, no app chrome.
 * "#/admin/model/<id>" is an admin looking at someone's saved model, read-only and leaving no trace.
 */
export type Route =
  | { page: "editor"; model?: string; sample?: string; robot?: boolean; jigsaw?: boolean }
  | { page: "signin"; next?: string }
  | { page: "signup"; next?: string }
  | { page: "account" }
  | { page: "library"; bin?: boolean; folder?: string; project?: string }
  | { page: "view"; token: string; frame?: boolean }
  | { page: "gallery" }
  | { page: "privacy" }
  | { page: "terms" }
  | { page: "admin" }
  | { page: "inspect"; model: string };

export function parseRoute(hash: string): Route {
  const [path = "", query = ""] = hash.replace(/^#\/?/, "").split("?");
  const q = new URLSearchParams(query);
  const [head, arg] = path.split("/");
  const next = q.get("next") ?? undefined;
  switch (head) {
    case "signin":
      return { page: "signin", next };
    case "signup":
      return { page: "signup", next };
    case "account":
      return { page: "account" };
    case "library": {
      // "#/library/folder/<id>" and "#/library/project/<id>" (#273, #274), so Back works through folders.
      const id = path.split("/")[2];
      if (arg === "folder" && id) return { page: "library", folder: decodeURIComponent(id) };
      if (arg === "project" && id) return { page: "library", project: decodeURIComponent(id) };
      return { page: "library", bin: arg === "bin" };
    }
    case "edit":
      return arg ? { page: "editor", model: decodeURIComponent(arg) } : { page: "editor" };
    case "sample":
      return arg ? { page: "editor", sample: decodeURIComponent(arg) } : { page: "editor" };
    case "robot":
      return { page: "editor", robot: true };
    case "jigsaw":
      return { page: "editor", jigsaw: true };
    case "view":
      if (!arg) return { page: "editor" };
      return q.get("frame") === "1" ? { page: "view", token: decodeURIComponent(arg), frame: true } : { page: "view", token: decodeURIComponent(arg) };
    case "gallery":
      return { page: "gallery" };
    case "privacy":
      return { page: "privacy" };
    case "terms":
      return { page: "terms" };
    case "admin": {
      const id = path.split("/")[2];
      return arg === "model" && id ? { page: "inspect", model: decodeURIComponent(id) } : { page: "admin" };
    }
    default:
      return { page: "editor" };
  }
}

export function go(hash: string) {
  window.location.hash = hash;
}

export function useRoute(): Route {
  const [hash, setHash] = useState(() => window.location.hash);
  useEffect(() => {
    const on = () => setHash(window.location.hash);
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  return parseRoute(hash);
}
