"""Community projects on the welcome card: makers suggest a model, an admin approves it.

A maker ticks "Suggest for the community" when they share a model, which makes sure it has a share link and marks it
suggested. Nothing shows to everyone until an admin approves it in the admin console. The welcome card lists approved
models that still have a live share link and aren't in the bin, newest first, and opens them by that link, where
anyone can open a copy. Taking the link away or deleting the model takes it off the card.
"""

import secrets
import sqlite3

from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import BaseModel

from .auth import CurrentUser, Writer, conn, is_admin

NOT_ADMIN = "That's for admins only."
NOT_FOUND = "That model isn't here."
#: How many approved projects the welcome card can show.
LIMIT = 12
LIVE_SHARE = "(s.expires IS NULL OR s.expires > strftime('%Y-%m-%d %H:%M:%f', 'now'))"


class Suggest(BaseModel):
    suggest: bool


class Decision(BaseModel):
    state: str


def router() -> APIRouter:
    r = APIRouter(prefix="/api", tags=["community"])

    def own(db: sqlite3.Connection, user_id: int, model_id: str) -> None:
        row = db.execute(
            "SELECT 1 FROM models WHERE id = ? AND user_id = ? AND deleted_at IS NULL", (model_id, user_id)
        ).fetchone()
        if not row:
            raise HTTPException(404, NOT_FOUND)

    def state_of(db: sqlite3.Connection, model_id: str) -> str | None:
        row = db.execute("SELECT state FROM community WHERE model_id = ?", (model_id,)).fetchone()
        return row["state"] if row else None

    @r.get("/models/{model_id}/community")
    def mine(model_id: str, request: Request, user: CurrentUser) -> dict:
        db = conn(request)
        own(db, user.id, model_id)
        return {"state": state_of(db, model_id)}

    @r.put("/models/{model_id}/community")
    def suggest(model_id: str, body: Suggest, request: Request, user: Writer) -> dict:
        """Suggests the model (sharing it by link if it isn't yet), or takes the suggestion back."""
        db = conn(request)
        own(db, user.id, model_id)
        with db:
            if not body.suggest:
                db.execute("DELETE FROM community WHERE model_id = ?", (model_id,))
                return {"state": None, "token": None}
            row = db.execute("SELECT token FROM shares WHERE model_id = ?", (model_id,)).fetchone()
            token = row["token"] if row else secrets.token_urlsafe(16)[:22]
            if not row:
                db.execute("INSERT INTO shares (token, model_id) VALUES (?, ?)", (token, model_id))
            # Suggesting again after a no asks again; an approved model stays approved.
            db.execute(
                "INSERT INTO community (model_id, state) VALUES (?, 'suggested') "
                "ON CONFLICT(model_id) DO UPDATE SET state = 'suggested', decided = NULL, "
                "suggested = strftime('%Y-%m-%d %H:%M:%f', 'now') WHERE state = 'rejected'",
                (model_id,),
            )
        return {"state": state_of(db, model_id), "token": token}

    @r.get("/community")
    def community(request: Request, response: Response) -> dict:
        """The approved projects, for the welcome card. Anyone can read it, signed in or not."""
        rows = (
            conn(request)
            .execute(
                "SELECT m.id, m.name, m.thumbnail IS NOT NULL AS pic, a.name AS maker, "
                "(SELECT s.token FROM shares s WHERE s.model_id = m.id AND "
                + LIVE_SHARE
                + " ORDER BY s.created LIMIT 1) AS token "
                "FROM community c JOIN models m ON m.id = c.model_id JOIN accounts a ON a.id = m.user_id "
                "WHERE c.state = 'approved' AND m.deleted_at IS NULL "
                "ORDER BY c.decided DESC LIMIT ?",
                (LIMIT * 2,),
            )
            .fetchall()
        )
        projects = [
            {
                "id": x["id"],
                "name": x["name"],
                "maker": x["maker"],
                "token": x["token"],
                "thumbnail": f"/api/shared/{x['token']}/thumbnail" if x["pic"] else None,
            }
            for x in rows
            if x["token"]
        ][:LIMIT]
        response.headers["Cache-Control"] = "public, max-age=300"
        return {"projects": projects}

    # --- Review -----------------------------------------------------------------------------------------------

    @r.get("/admin/community")
    def review_list(request: Request, user: CurrentUser) -> dict:
        if not is_admin(request, user):
            raise HTTPException(403, NOT_ADMIN)
        rows = (
            conn(request)
            .execute(
                "SELECT m.id, m.name, m.thumbnail IS NOT NULL AS pic, a.name AS maker, c.state, c.suggested, c.decided, "
                "(SELECT s.token FROM shares s WHERE s.model_id = m.id AND "
                + LIVE_SHARE
                + " ORDER BY s.created LIMIT 1) AS token "
                "FROM community c JOIN models m ON m.id = c.model_id JOIN accounts a ON a.id = m.user_id "
                "WHERE m.deleted_at IS NULL "
                "ORDER BY c.state = 'suggested' DESC, c.suggested DESC LIMIT 500"
            )
            .fetchall()
        )
        return {
            "projects": [
                {
                    "id": x["id"],
                    "name": x["name"],
                    "maker": x["maker"],
                    "state": x["state"],
                    "suggested": x["suggested"],
                    "decided": x["decided"],
                    "token": x["token"],
                    "thumbnail": f"/api/shared/{x['token']}/thumbnail" if x["pic"] and x["token"] else None,
                }
                for x in rows
            ]
        }

    @r.post("/admin/community/{model_id}")
    def decide(model_id: str, body: Decision, request: Request, user: Writer) -> dict:
        if not is_admin(request, user):
            raise HTTPException(403, NOT_ADMIN)
        if body.state not in ("approved", "rejected", "suggested"):
            raise HTTPException(422, "A project is suggested, approved or rejected.")
        db = conn(request)
        with db:
            n = db.execute(
                "UPDATE community SET state = ?, decided = CASE WHEN ? = 'suggested' THEN NULL "
                "ELSE strftime('%Y-%m-%d %H:%M:%f', 'now') END WHERE model_id = ?",
                (body.state, body.state, model_id),
            ).rowcount
        if not n:
            raise HTTPException(404, "That model wasn't suggested.")
        return {"id": model_id, "state": body.state}

    return r
