import { useEffect, useState } from "react";
import { Button } from "@bettercad/ui";
import { ApiError, serverTime, type Api, type CommunitySuggestion, type CommunityState } from "../cloud/api";
import { ago } from "../files/autosave";

/**
 * Models makers suggested for the community, the ones waiting first. Approving one puts it on everyone's welcome card,
 * with the maker's name, opened by its share link; rejecting it keeps it off.
 */
const LABEL: Record<CommunityState, string> = { suggested: "Waiting for a look", approved: "On the welcome card", rejected: "Turned down" };

function SuggestionRow({ p, url, onSet }: { p: CommunitySuggestion; url: (path: string) => string; onSet: (state: CommunityState) => void }) {
  return (
    <li className="bc-admin-user">
      <details open={p.state === "suggested"}>
        <summary>
          <span className="bc-admin-name">{p.name}</span>
          <span className="bc-page-note">
            By {p.maker} · Suggested {ago(Date.now() - serverTime(p.suggested))} · {p.token ? LABEL[p.state] : "Link turned off"}
          </span>
        </summary>
        <div className="bc-admin-detail">
          {p.thumbnail && (
            <span className="bc-admin-thumb">
              <img src={url(p.thumbnail)} alt="" loading="lazy" />
            </span>
          )}
          <div className="bc-lib-tools">
            {p.token && (
              <a className="bc-btn" href={`#/view/${p.token}`} target="_blank" rel="noreferrer">
                View
              </a>
            )}
            {p.state !== "approved" && p.token && <Button label="Approve" title={`Show ${p.name} on the welcome card`} onClick={() => onSet("approved")} />}
            {p.state !== "rejected" && <Button label="Turn down" title={`Keep ${p.name} off the welcome card`} onClick={() => onSet("rejected")} />}
            {p.state !== "suggested" && <Button label="Back to waiting" onClick={() => onSet("suggested")} />}
          </div>
        </div>
      </details>
    </li>
  );
}

export function AdminCommunity({ api }: { api: Api }) {
  const [list, setList] = useState<CommunitySuggestion[] | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    api.adminCommunity().then(
      (r) => live && setList(r.projects),
      (e: unknown) => live && setError(e instanceof ApiError ? e.message : "The community suggestions couldn't be loaded."),
    );
    return () => {
      live = false;
    };
  }, [api]);
  const set = async (p: CommunitySuggestion, state: CommunityState) => {
    setError("");
    try {
      await api.decideCommunity(p.id, state);
      setList((now) => now?.map((x) => (x.id === p.id ? { ...x, state } : x)) ?? null);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : `${p.name} couldn't be changed.`);
    }
  };
  const waiting = list?.filter((p) => p.state === "suggested").length ?? 0;
  const shown = list?.filter((p) => p.state === "approved").length ?? 0;
  return (
    <>
      <h2>Community projects</h2>
      <p className="bc-page-note">
        {list
          ? list.length
            ? `${waiting} waiting for a look, ${shown} on the welcome card`
            : "Nobody has suggested a model yet. Makers tick Suggest it for the community when they share one."
          : error
            ? ""
            : "Loading suggestions…"}
      </p>
      {error && (
        <p className="bc-page-error" role="alert">
          {error}
        </p>
      )}
      {list && list.length > 0 && (
        <ul className="bc-admin-users" aria-label="Community suggestions">
          {list.map((p) => (
            <SuggestionRow key={p.id} p={p} url={api.url} onSet={(s) => void set(p, s)} />
          ))}
        </ul>
      )}
    </>
  );
}
