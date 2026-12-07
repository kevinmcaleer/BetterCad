/**
 * The server's API (#87, #88): accounts, saved models, versions, share links and import blobs. Everything here is
 * optional: the editor works fully without a server, and every call fails with an ApiError the caller can show.
 */

/** A signed-in person: their kevsrobots.com account (#88). `name` is the username. */
export interface Account {
  id: number;
  username: string;
  name: string;
  email: string | null;
  theme: string | null;
  csrf: string;
  /** Can open the admin console (#/admin). The server checks again on every admin call. */
  admin?: boolean;
}

/** Where to sign in, make an account or manage it: pages on kevsrobots.com that send you back here. */
export interface AuthLinks {
  signin_url: string;
  signup_url: string;
  account_url: string;
  /** Set when kevsrobots.com can't be asked who you are just now. */
  problem?: string | null;
}

interface Session extends AuthLinks {
  user: { id: number; username: string; email: string | null } | null;
  csrf_token: string;
}

/** A model its maker suggested for the community and an admin approved: shown on the welcome card. */
export interface CommunityProject {
  id: string;
  name: string;
  /** The maker's name. */
  maker: string;
  /** The model's share link token ("#/view/<token>"). */
  token: string;
  /** A path under the API, or null when the model has no picture. */
  thumbnail: string | null;
}

export type CommunityState = "suggested" | "approved" | "rejected";

/** A suggestion as the admin console lists it. */
export interface CommunitySuggestion extends Omit<CommunityProject, "token"> {
  state: CommunityState;
  suggested: string;
  decided: string | null;
  /** Null when the maker has since turned the link off. */
  token: string | null;
}

export interface ModelSummary {
  id: string;
  name: string;
  version: number;
  created: string;
  modified: string;
  deleted_at: string | null;
  /** A path under the API, or null when the model has no picture. */
  thumbnail: string | null;
  /** The folder it lives in (#273), or null. A model in a folder also has its folder's project. */
  folder_id?: string | null;
  /** The project it lives in (#274), or null for My models. */
  project_id?: string | null;
  /** Bytes the model takes from your quota, every saved version together. Only in the models list. */
  size?: number;
  /** How many versions are saved. Only in the models list. */
  versions?: number;
}

export interface ModelFull extends ModelSummary {
  bcad: string;
  note: string | null;
}

export interface VersionInfo {
  number: number;
  size: number;
  created: string;
  note: string | null;
  thumbnail: string | null;
}

export interface Shared {
  name: string;
  owner: string;
  version: number;
  modified: string;
  bcad: string;
  thumbnail: string | null;
}

/** Someone's saved model as an admin opens it: read-only, newest version. */
export interface AdminLook {
  id: string;
  name: string;
  owner: string;
  version: number;
  modified: string;
  deleted_at: string | null;
  bcad: string;
}

/** Where an open model's imported files come from: a share link's token, or an admin's look at a model. */
export type BlobSource = string | { admin: string };

/** A folder (#273): at the top of My models, in a project, or in another folder. */
export interface Folder {
  id: string;
  name: string;
  parent_id: string | null;
  project_id: string | null;
  created: string;
  modified: string;
  deleted_at: string | null;
  /** Models directly inside. */
  models: number;
  /** Folders directly inside. */
  folders: number;
}

/** A project (#274): one build's models and folders, with a readme and a cover picture. */
export interface Project {
  id: string;
  name: string;
  /** Markdown. */
  readme: string;
  /** A path under the API, or null. */
  cover: string | null;
  created: string;
  modified: string;
  deleted_at: string | null;
  /** Models in it, at any depth. */
  models: number;
  /** Bytes its models take from your space, pieces they share counted once. Missing from the bin. */
  size?: number;
}

/** Where a model or folder lives: a folder, a project's top level, or My models when both are empty. */
export interface Place {
  folder_id?: string | null;
  project_id?: string | null;
}

export interface Usage {
  models: number;
  bytes: number;
  quota: number;
}

/** A saved model as the admin console lists it: names, dates and sizes, never the model itself. */
export interface AdminModel {
  id: string;
  name: string;
  version: number;
  versions: number;
  size: number;
  created: string;
  modified: string;
  deleted_at: string | null;
  shared: boolean;
  /** The project it sits in, directly or inside one of the project's folders. */
  project_id: string | null;
  thumbnail: string | null;
}

/** A project someone has made, with how much is in it. */
export interface AdminProject {
  id: string;
  name: string;
  created: string;
  modified: string;
  deleted_at: string | null;
  /** Models in it, not counting the bin. */
  models: number;
  size: number;
  cover: string | null;
  /** The cover, or else the newest picture of a model inside. */
  thumbnail: string | null;
}

/** A spell of use with no gap of 30 minutes or more. */
export interface AdminVisit {
  started: string;
  ended: string;
}

/** Someone who has signed in to BetterCad, with the models they have saved. */
export interface AdminUser {
  id: number;
  username: string;
  /** What kevsrobots.com last said, or null before it was recorded. */
  email: string | null;
  joined: string;
  /** The moment they last used BetterCad, to within 5 minutes, or null before it was recorded. */
  last_active: string | null;
  /** Their latest visits, newest first. */
  visits: AdminVisit[];
  /** Visits started in the last 30 days. */
  visits_month: number;
  /** The day they last used BetterCad ("2026-11-09"), or null before it was recorded. */
  last_seen: string | null;
  /** An account from before kevsrobots.com sign-in that nobody has claimed yet. */
  set_aside: boolean;
  last_saved: string | null;
  size: number;
  projects: AdminProject[];
  models: AdminModel[];
}

/**
 * Why a call with status 0 got no answer from BetterCad: the request never left (`network`: offline, DNS, a dropped
 * connection) or something else answered in its place (`no-server`: a static host's HTML, or a proxy's bare 5xx
 * page while the server is down or restarting). `http` is that other answer's status, when there was one.
 */
export type NoAnswer = { why: "network" } | { why: "no-server"; http: number };

export class ApiError extends Error {
  override name = "ApiError";
  constructor(
    message: string,
    readonly status: number,
    readonly data?: unknown,
    readonly noAnswer?: NoAnswer,
  ) {
    super(message);
  }
}

export const OFFLINE = "You're offline, or BetterCad's server can't be reached.";

/** Server times are UTC without a zone ("2026-11-07 09:12:03.120"). */
export const serverTime = (t: string) => Date.parse(t.replace(" ", "T") + (t.endsWith("Z") ? "" : "Z"));

export type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

export function createApi(base = "api/", f: Fetch = (i, o) => fetch(i, o)) {
  let csrf = "";

  async function call<T>(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<T> {
    const h: Record<string, string> = { ...headers };
    if (method !== "GET" && method !== "HEAD") h["X-CSRF-Token"] = csrf;
    let payload: BodyInit | undefined;
    if (body instanceof Blob || body instanceof ArrayBuffer || body instanceof Uint8Array) payload = body as BodyInit;
    else if (body !== undefined) {
      h["Content-Type"] = "application/json";
      payload = JSON.stringify(body);
    }
    let r: Response;
    try {
      r = await f(base + path, { method, headers: h, body: payload, credentials: "same-origin" });
    } catch {
      throw new ApiError(OFFLINE, 0, undefined, { why: "network" });
    }
    if (method === "HEAD") return r.ok as unknown as T;
    const type = r.headers.get("content-type") ?? "";
    const data: unknown = type.includes("json") ? await r.json().catch(() => null) : null;
    // A static host answers with the app's HTML, and a proxy with nothing behind it with a bare 5xx: no server.
    if (!type.includes("json") && r.status !== 413) throw new ApiError(OFFLINE, 0, undefined, { why: "no-server", http: r.status });
    if (!r.ok) {
      const detail = (data as { detail?: unknown } | null)?.detail;
      const message =
        typeof detail === "string"
          ? detail
          : typeof (detail as { message?: string } | undefined)?.message === "string"
            ? (detail as { message: string }).message
            : r.status === 413
              ? "That's too big to save."
              : r.status >= 500
                ? OFFLINE
                : "That didn't work.";
      throw new ApiError(message, r.status, detail);
    }
    return data as T;
  }

  const remember = (a: Account) => {
    csrf = a.csrf;
    return a;
  };
  const session = async (next?: string) => {
    const s = await call<Session>("GET", `auth/session${next ? `?next=${encodeURIComponent(next)}` : ""}`);
    csrf = s.csrf_token;
    return s;
  };
  const m = (id: string) => `models/${encodeURIComponent(id)}`;

  return {
    /** The signed-in account, or null when signed out. Throws ApiError(0) when there is no server. */
    async me(): Promise<Account | null> {
      try {
        const s = await session();
        if (s.problem) throw new ApiError(s.problem, 503);
        // The account adds what only BetterCad keeps (the theme).
        return s.user ? remember(await call<Account>("GET", "account")) : null;
      } catch (e) {
        if (e instanceof ApiError && e.status === 401) return null;
        // A static host (GitHub Pages) answers with HTML or a 404: no accounts there.
        if (e instanceof ApiError && e.status === 404) throw new ApiError(OFFLINE, 0);
        throw e;
      }
    },
    /** kevsrobots.com's sign-in pages, set to send you back to `next` (a hash route) afterwards. */
    links: async (next = "#/library"): Promise<AuthLinks> => {
      const { signin_url, signup_url, account_url, problem } = await session(next);
      return { signin_url, signup_url, account_url, problem: problem ?? null };
    },
    /** Signs out of kevsrobots.com: the cookie is shared, so every kevsrobots app signs out. */
    async signOut() {
      await call<Session>("POST", "auth/logout");
      csrf = "";
      return { ok: true as const };
    },
    updateMe: async (change: { theme?: string }) => remember(await call<Account>("PATCH", "account", change)),
    /** Deletes your models, files and settings here. Your kevsrobots.com account stays. */
    deleteMe: (confirm_username: string) => call<{ ok: true }>("DELETE", "account", { confirm_username }),

    /**
     * Saved models: every one, or with `folder`, `project` (its top level) or `top` (My models' top level) only the
     * ones there.
     */
    list: (
      o: { q?: string; sort?: "modified" | "name"; bin?: boolean; limit?: number; offset?: number; folder?: string; project?: string; top?: boolean } = {},
    ) => {
      const p = new URLSearchParams();
      if (o.q) p.set("q", o.q);
      if (o.folder) p.set("folder", o.folder);
      else if (o.project) p.set("project", o.project);
      else if (o.top) p.set("top", "true");
      if (o.sort) p.set("sort", o.sort);
      if (o.bin) p.set("bin", "true");
      p.set("limit", String(o.limit ?? 200));
      if (o.offset) p.set("offset", String(o.offset));
      return call<{ models: ModelSummary[]; total: number }>("GET", `models?${p}`);
    },
    create: (name: string, bcad: string, note?: string, place: Place = {}) => call<ModelSummary>("POST", "models", { name, bcad, note, ...place }),
    get: (id: string) => call<ModelFull>("GET", m(id)),
    /** Saves a new version. `ifMatch` is the version this save follows; a 409 means another tab saved first. */
    save: (id: string, bcad: string, o: { note?: string; name?: string; ifMatch?: number } = {}) =>
      call<{ version: number }>("PUT", m(id), { bcad, note: o.note, name: o.name }, o.ifMatch ? { "If-Match": String(o.ifMatch) } : {}),
    /** Replaces a version's picture with a rendered one (a PNG, JPEG or WebP data URL), and the large one for the peek. */
    setThumbnail: (id: string, version: number, thumbnail: string, picture?: string) =>
      call<ModelSummary>("PUT", `${m(id)}/versions/${version}/thumbnail`, { thumbnail, picture }),
    rename: (id: string, name: string) => call<ModelSummary>("PATCH", m(id), { name }),
    duplicate: (id: string) => call<ModelSummary>("POST", `${m(id)}/duplicate`),
    remove: (id: string, forever = false) => call<{ ok: true }>("DELETE", `${m(id)}${forever ? "?forever=true" : ""}`),
    undelete: (id: string) => call<ModelSummary>("POST", `${m(id)}/restore`),
    /** Any other call, for the parts of the app that load later (folders and projects, #273). */
    call,
    versions: (id: string) => call<{ versions: VersionInfo[] }>("GET", `${m(id)}/versions`),
    version: (id: string, n: number) => call<ModelFull & VersionInfo>("GET", `${m(id)}/versions/${n}`),
    noteVersion: (id: string, n: number, note: string) => call<VersionInfo>("PATCH", `${m(id)}/versions/${n}`, { note }),
    restoreVersion: (id: string, n: number) => call<{ version: number }>("POST", `${m(id)}/versions/${n}/restore`),
    share: (id: string) => call<{ token: string }>("POST", `${m(id)}/share`),
    unshare: (id: string) => call<{ ok: true }>("DELETE", `${m(id)}/share`),
    /** Whether the model is suggested for the community (the welcome card), and how an admin decided. */
    communityState: (id: string) => call<{ state: CommunityState | null }>("GET", `${m(id)}/community`),
    /** Suggests the model for the community, sharing it by link, or takes the suggestion back. */
    suggest: (id: string, suggest: boolean) => call<{ state: CommunityState | null; token: string | null }>("PUT", `${m(id)}/community`, { suggest }),
    shared: (token: string) => call<Shared>("GET", `shared/${encodeURIComponent(token)}`),
    hasBlob: (hash: string) => call<boolean>("HEAD", `blobs/${hash}`),
    putBlob: (hash: string, bytes: Uint8Array, mime = "application/octet-stream") =>
      call<{ hash: string; stored: boolean }>("PUT", `blobs/${hash}`, new Blob([bytes as BlobPart], { type: mime })),
    async getBlob(hash: string, from?: BlobSource): Promise<Uint8Array> {
      const path =
        typeof from === "object"
          ? `admin/models/${encodeURIComponent(from.admin)}/blobs/${hash}`
          : from
            ? `shared/${encodeURIComponent(from)}/blobs/${hash}`
            : `blobs/${hash}`;
      let r: Response;
      try {
        r = await f(base + path, { credentials: "same-origin" });
      } catch {
        throw new ApiError(OFFLINE, 0);
      }
      if (!r.ok) throw new ApiError("A file this model imports is missing.", r.status);
      return new Uint8Array(await r.arrayBuffer());
    },
    usage: () => call<Usage>("GET", "me/usage"),
    /** Printer profiles (#180), each the editor's own JSON. */
    printers: () => call<{ printers: (Record<string, unknown> & { id: string; name: string; modified: string })[] }>("GET", "printers"),
    savePrinter: (id: string, name: string, data: Record<string, unknown>) =>
      call<Record<string, unknown> & { id: string; modified: string }>("PUT", `printers/${encodeURIComponent(id)}`, { name, data }),
    deletePrinter: (id: string) => call<{ ok: true }>("DELETE", `printers/${encodeURIComponent(id)}`),
    /** Ask AI keys saved to the account (encrypted on the server), by provider. */
    aiKeys: () => call<{ keys: Record<string, { key: string; modified: string }> }>("GET", "ai/keys"),
    saveAiKey: (provider: string, key: string) => call<{ ok: true }>("PUT", `ai/keys/${encodeURIComponent(provider)}`, { key }),
    deleteAiKey: (provider: string) => call<{ ok: true }>("DELETE", `ai/keys/${encodeURIComponent(provider)}`),
    /** The admin console: every user and their models. 403 unless the account is an admin. */
    /** Opens someone's model read-only for an admin. The server writes nothing for it. */
    adminModel: (id: string) => call<AdminLook>("GET", `admin/models/${encodeURIComponent(id)}`),
    adminUsers: () => call<{ users: AdminUser[]; totals: { users: number; models: number; size: number } }>("GET", "admin/users"),
    /** The community projects on the welcome card, newest first. */
    community: () => call<{ projects: CommunityProject[] }>("GET", "community"),
    /** The admin console: every suggestion, the ones waiting first. 403 unless the account is an admin. */
    adminCommunity: () => call<{ projects: CommunitySuggestion[] }>("GET", "admin/community"),
    decideCommunity: (id: string, state: CommunityState) =>
      call<{ id: string; state: CommunityState }>("POST", `admin/community/${encodeURIComponent(id)}`, { state }),
    /** An API path (thumbnails) as a URL the page can load. */
    url: (path: string) => base + path.replace(/^\/?api\//, ""),
  };
}

export type Api = ReturnType<typeof createApi>;
