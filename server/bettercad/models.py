"""Saved models, their versions, share links and import blobs (#87, #92).

Every save is a version. A model row holds the name, the latest version number and its thumbnail; each version
holds a manifest of the pieces its .bcad is cut into, which it shares with the account's other versions
(chunks.py). Another user's ids answer 404, never 403, so ids leak nothing.
"""

import base64
import binascii
import json
import re
import secrets
import shutil
import sqlite3
import time
import zlib
from collections import defaultdict, deque
from pathlib import Path
from typing import Annotated

from fastapi import APIRouter, Header, HTTPException, Query, Request, Response
from pydantic import BaseModel, Field

from . import chunks, facts, where
from .auth import CurrentUser, User, Writer, conn

HASH = re.compile(r"^[A-Za-z0-9_-]{8,128}$")
THUMB = re.compile(r"^data:(image/(?:png|jpeg|webp));base64,(.+)$", re.S)
WRITES_PER_MINUTE = 60
NOT_FOUND = "That model isn't here. It may have been deleted."
THUMB_BYTES = 256 * 1024
#: The large picture a peek shows: a 1600 by 1000 JPEG is about 150 to 400 KB.
PICTURE_BYTES = 1536 * 1024
RENDER_BYTES = 4 * 1024 * 1024
SHOT = re.compile(r"^[A-Za-z0-9_-]{1,64}$")


def tag(thumb: str) -> str:
    """A short tag for a thumbnail, so its URL changes when a rendered picture replaces it and caches miss."""
    return format(zlib.crc32(thumb.encode()), "08x")


class Limiter:
    """Writes per user per minute, in memory: the app is one process on one machine."""

    def __init__(self, limit: int, window: float = 60.0) -> None:
        self.limit, self.window = limit, window
        self.hits: dict[int, deque[float]] = defaultdict(deque)

    def check(self, user_id: int) -> None:
        now = time.monotonic()
        hits = self.hits[user_id]
        while hits and hits[0] <= now - self.window:
            hits.popleft()
        if len(hits) >= self.limit:
            raise HTTPException(429, "That's a lot of saves at once. Wait a minute, then try again.")
        hits.append(now)


class BlobStore:
    """Import files on disk, one folder per user, named by hash."""

    def __init__(self, root: Path) -> None:
        self.root = root

    def path(self, user_id: int, h: str) -> Path:
        return self.root / str(user_id) / h

    def write(self, user_id: int, h: str, data: bytes) -> None:
        p = self.path(user_id, h)
        p.parent.mkdir(parents=True, exist_ok=True)
        tmp = p.with_suffix(".part")
        tmp.write_bytes(data)
        tmp.replace(p)

    def forget_user(self, user_id: int) -> None:
        shutil.rmtree(self.root / str(user_id), ignore_errors=True)


class NewModel(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    bcad: str
    note: str | None = Field(default=None, max_length=200)
    #: Where it goes (#273): a folder, a project's top level, or My models when both are empty.
    folder_id: str | None = None
    project_id: str | None = None


class Move(BaseModel):
    folder_id: str | None = None
    project_id: str | None = None


class Many(BaseModel):
    """Several models at once (the selection in My models): at most a page of them."""

    ids: list[str] = Field(min_length=1, max_length=200)


class MoveMany(Many, Move):
    pass


class Save(BaseModel):
    bcad: str
    note: str | None = Field(default=None, max_length=200)
    name: str | None = Field(default=None, min_length=1, max_length=200)


class Rename(BaseModel):
    name: str = Field(min_length=1, max_length=200)


class Thumbnail(BaseModel):
    thumbnail: str = Field(max_length=THUMB_BYTES)
    #: The same render, large, for the peek in My models.
    picture: str | None = Field(default=None, max_length=PICTURE_BYTES)


class RenderPicture(BaseModel):
    image: str = Field(max_length=RENDER_BYTES)
    key: str = Field(max_length=128)


class Note(BaseModel):
    note: str = Field(max_length=200)


def image(data_url: str | None, cache: str) -> Response:
    """A stored data-URL picture as an image response, or 404."""
    m = THUMB.match(data_url or "")
    if not m:
        raise HTTPException(404, "There's no picture for that model.")
    try:
        body = base64.b64decode(m.group(2), validate=False)
    except binascii.Error:
        raise HTTPException(404, "There's no picture for that model.") from None
    return Response(body, media_type=m.group(1), headers={"Cache-Control": cache})


def thumbnail_of(bcad: str) -> str | None:
    """The .bcad's thumbnail data URL, or None. Refuses text that isn't a BetterCad model."""
    try:
        data = json.loads(bcad)
    except ValueError:
        raise HTTPException(422, "That isn't a BetterCad model.") from None
    if not isinstance(data, dict) or not ("document" in data or "features" in data):
        raise HTTPException(422, "That isn't a BetterCad model.")
    thumb = data.get("thumbnail")
    return thumb if isinstance(thumb, str) and THUMB.match(thumb) else None


def router(settings) -> APIRouter:
    r = APIRouter(prefix="/api", tags=["models"])
    limit = settings.max_upload_mb * 1024 * 1024
    quota = settings.user_quota_mb * 1024 * 1024
    limiter = Limiter(WRITES_PER_MINUTE)

    def too_big() -> HTTPException:
        return HTTPException(413, f"That's over the {settings.max_upload_mb} MB limit for one save.")

    def check_size(request: Request) -> None:
        length = request.headers.get("content-length")
        if length and length.isdigit() and int(length) > limit:
            raise too_big()

    def used(db: sqlite3.Connection, user_id: int) -> int:
        b = db.execute("SELECT COALESCE(SUM(size), 0) FROM blobs WHERE user_id = ?", (user_id,)).fetchone()[0]
        return chunks.used(db, user_id) + b

    def write_check(db: sqlite3.Connection, user: User, adding: int, storing: int | None = None) -> None:
        """`adding` is the save's size, against the one-save limit; `storing` at most what it adds to the quota."""
        if adding > limit:
            raise too_big()
        limiter.check(user.id)
        if used(db, user.id) + (adding if storing is None else storing) > quota:
            raise HTTPException(
                413, f"You've used your {settings.user_quota_mb} MB. Delete some models or old versions to save more."
            )

    def own(db: sqlite3.Connection, user: User, model_id: str, binned: bool | None = False) -> sqlite3.Row:
        row = db.execute("SELECT * FROM models WHERE id = ? AND user_id = ?", (model_id, user.id)).fetchone()
        if not row or (binned is not None and bool(row["deleted_at"]) != binned):
            raise HTTPException(404, NOT_FOUND)
        return row

    def add_version(db: sqlite3.Connection, user_id: int, model_id: str, number: int, bcad: str, note: str | None) -> str | None:
        raw = bcad.encode()
        thumb = thumbnail_of(bcad)
        cur = db.execute(
            "INSERT INTO versions (model_id, number, bcad_json, size, thumbnail, note, chunked) VALUES (?, ?, ?, ?, ?, ?, 1)",
            (model_id, number, b"", len(raw), thumb, note),
        )
        manifest = chunks.store(db, user_id, cur.lastrowid, bcad, thumb)
        db.execute("UPDATE versions SET bcad_json = ? WHERE id = ?", (manifest, cur.lastrowid))
        db.execute(
            "UPDATE models SET version = ?, thumbnail = ?, facts = ?,"
            " modified = strftime('%Y-%m-%d %H:%M:%f', 'now') WHERE id = ?",
            (number, thumb, facts.facts_text(bcad), model_id),
        )
        return thumb

    def summary(row: sqlite3.Row) -> dict:
        return {
            "id": row["id"],
            "name": row["name"],
            "version": row["version"],
            "created": row["created"],
            "modified": row["modified"],
            "deleted_at": row["deleted_at"],
            "folder_id": row["folder_id"],
            "project_id": row["project_id"],
            "thumbnail": f"/api/models/{row['id']}/thumbnail?v={row['version']}.{tag(row['thumbnail'])}"
            if row["thumbnail"]
            else None,
        }

    def version_row(db: sqlite3.Connection, model_id: str, n: int) -> sqlite3.Row:
        row = db.execute("SELECT * FROM versions WHERE model_id = ? AND number = ?", (model_id, n)).fetchone()
        if not row:
            raise HTTPException(404, "That version isn't here any more.")
        return row

    def version_info(model_id: str, v: sqlite3.Row) -> dict:
        return {
            "number": v["number"],
            "size": v["size"],
            "created": v["created"],
            "note": v["note"],
            "thumbnail": f"/api/models/{model_id}/versions/{v['number']}/thumbnail?h={tag(v['thumbnail'])}"
            if v["thumbnail"]
            else None,
        }

    def text(db: sqlite3.Connection, model: sqlite3.Row, v: sqlite3.Row) -> str:
        return chunks.load(db, model["user_id"], v)

    def full(db: sqlite3.Connection, model: sqlite3.Row, v: sqlite3.Row) -> dict:
        return {**summary(model), "bcad": text(db, model, v), "note": v["note"]}

    def saving(bcad: str) -> int:
        """At most what a save adds to the quota: the whole of it, compressed. Pieces it shares cost nothing."""
        return len(zlib.compress(bcad.encode(), 1))

    # --- Models -----------------------------------------------------------------------------------------------

    @r.get("/models")
    def list_models(
        request: Request,
        user: CurrentUser,
        limit_: Annotated[int, Query(alias="limit", ge=1, le=200)] = 50,
        offset: Annotated[int, Query(ge=0)] = 0,
        q: str = "",
        sort: Annotated[str, Query(pattern="^(modified|name)$")] = "modified",
        bin: bool = False,
        folder: str | None = None,
        project: str | None = None,
        top: bool = False,
    ) -> dict:
        """Every model, or with `folder`, `project` (its top level) or `top` (My models' top level) just those (#273).
        The bin lists what was put there itself, not what went with a folder or project."""
        db = conn(request)
        where_ = "user_id = ? AND " + ("deleted_at IS NOT NULL AND binned_by IS NULL" if bin else "deleted_at IS NULL")
        args: list = [user.id]
        if folder:
            where_ += " AND folder_id = ?"
            args.append(folder)
        elif project:
            where_ += " AND project_id = ? AND folder_id IS NULL"
            args.append(project)
        elif top:
            where_ += " AND project_id IS NULL AND folder_id IS NULL"
        if q:
            where_ += " AND name LIKE ? ESCAPE '\\'"
            args.append("%" + q.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%")
        order = "name COLLATE NOCASE ASC" if sort == "name" else "modified DESC"
        total = db.execute(f"SELECT COUNT(*) FROM models WHERE {where_}", args).fetchone()[0]
        rows = db.execute(
            f"SELECT m.*, {chunks.MODEL_BYTES} AS bytes,"
            f" (SELECT COUNT(*) FROM versions v WHERE v.model_id = m.id) AS versions"
            f" FROM models m WHERE {where_} ORDER BY {order}, id LIMIT ? OFFSET ?",
            [*args, limit_, offset],
        )
        # Size is what the model takes from the quota: the pieces its versions use, each once, as /api/me/usage counts.
        return {"models": [{**summary(x), "size": x["bytes"], "versions": x["versions"]} for x in rows], "total": total}

    @r.post("/models", status_code=201)
    def create(body: NewModel, request: Request, user: Writer) -> dict:
        check_size(request)
        db = conn(request)
        write_check(db, user, len(body.bcad.encode()), saving(body.bcad))
        folder_id, project_id = where.resolve(db, user.id, body.folder_id, body.project_id)
        model_id = secrets.token_urlsafe(9)
        with db:
            db.execute(
                "INSERT INTO models (id, user_id, name, folder_id, project_id) VALUES (?, ?, ?, ?, ?)",
                (model_id, user.id, body.name.strip(), folder_id, project_id),
            )
            add_version(db, user.id, model_id, 1, body.bcad, body.note)
        return summary(own(db, user, model_id))

    # Several at once (the selection in My models). Registered before "/models/{model_id}/…" so "bulk" isn't an id.
    # All or nothing: one id that isn't yours, or is already in the bin, answers 404 and nothing changes.

    def own_all(db: sqlite3.Connection, user: User, ids: list[str], binned: bool | None = False) -> list[str]:
        unique = list(dict.fromkeys(ids))
        for model_id in unique:
            own(db, user, model_id, binned)
        return unique

    @r.post("/models/bulk/move")
    def move_many(body: MoveMany, request: Request, user: Writer) -> dict:
        db = conn(request)
        ids = own_all(db, user, body.ids)
        folder_id, project_id = where.resolve(db, user.id, body.folder_id, body.project_id)
        with db:
            db.execute(
                f"UPDATE models SET folder_id = ?, project_id = ? WHERE id IN ({where.marks(ids)})", (folder_id, project_id, *ids)
            )
        return {"moved": len(ids)}

    @r.post("/models/bulk/delete")
    def delete_many(body: Many, request: Request, user: Writer) -> dict:
        """Puts them in the bin, as one at a time does; restore brings them back."""
        db = conn(request)
        ids = own_all(db, user, body.ids)
        with db:
            db.execute(f"UPDATE models SET deleted_at = {where.NOW} WHERE id IN ({where.marks(ids)})", ids)
            db.execute(f"DELETE FROM shares WHERE model_id IN ({where.marks(ids)})", ids)
        return {"deleted": len(ids)}

    @r.post("/models/bulk/restore")
    def restore_many(body: Many, request: Request, user: Writer) -> dict:
        db = conn(request)
        ids = own_all(db, user, body.ids, binned=True)
        for model_id in ids:
            undelete(model_id, request, user)
        return {"restored": len(ids)}

    @r.get("/models/{model_id}")
    def get_model(model_id: str, request: Request, user: CurrentUser) -> dict:
        db = conn(request)
        m = own(db, user, model_id)
        return full(db, m, version_row(db, model_id, m["version"]))

    @r.put("/models/{model_id}")
    def save(
        model_id: str,
        body: Save,
        request: Request,
        user: Writer,
        if_match: Annotated[str | None, Header()] = None,
    ) -> dict:
        check_size(request)
        db = conn(request)
        write_check(db, user, len(body.bcad.encode()), saving(body.bcad))
        with db:
            m = own(db, user, model_id)
            expected = (if_match or "").strip('"W/ ')
            if expected and expected != str(m["version"]):
                raise HTTPException(409, {"message": "This model changed in another tab.", "version": m["version"]})
            n = m["version"] + 1
            add_version(db, user.id, model_id, n, body.bcad, body.note)
            if body.name:
                db.execute("UPDATE models SET name = ? WHERE id = ?", (body.name.strip(), model_id))
        return {"version": n}

    @r.patch("/models/{model_id}")
    def rename(model_id: str, body: Rename, request: Request, user: Writer) -> dict:
        db = conn(request)
        own(db, user, model_id)
        with db:
            db.execute(
                "UPDATE models SET name = ?, modified = strftime('%Y-%m-%d %H:%M:%f', 'now') WHERE id = ?",
                (body.name.strip(), model_id),
            )
        return summary(own(db, user, model_id))

    @r.post("/models/{model_id}/duplicate", status_code=201)
    def duplicate(model_id: str, request: Request, user: Writer) -> dict:
        db = conn(request)
        m = own(db, user, model_id)
        v = version_row(db, model_id, m["version"])
        bcad = text(db, m, v)
        # The copy shares every piece with the original, so it costs only its manifest.
        write_check(db, user, v["size"], len(v["bcad_json"]))
        copy = secrets.token_urlsafe(9)
        with db:
            # The copy sits beside the original.
            db.execute(
                "INSERT INTO models (id, user_id, name, folder_id, project_id) VALUES (?, ?, ?, ?, ?)",
                (copy, user.id, f"{m['name']} copy", m["folder_id"], m["project_id"]),
            )
            add_version(db, user.id, copy, 1, bcad, f"Copied from {m['name']}")
            # The rendered picture, which may have replaced the one in the file.
            db.execute("UPDATE versions SET thumbnail = ? WHERE model_id = ? AND number = 1", (v["thumbnail"], copy))
            db.execute("UPDATE models SET thumbnail = ? WHERE id = ?", (v["thumbnail"], copy))
        return summary(own(db, user, copy))

    @r.delete("/models/{model_id}")
    def delete(model_id: str, request: Request, user: Writer, forever: bool = False) -> dict:
        db = conn(request)
        own(db, user, model_id, binned=None)
        if forever:
            with db:
                db.execute("DELETE FROM models WHERE id = ?", (model_id,))
            chunks.sweep(db, user.id)
            return {"ok": True}
        with db:
            db.execute("UPDATE models SET deleted_at = strftime('%Y-%m-%d %H:%M:%f', 'now') WHERE id = ?", (model_id,))
            db.execute("DELETE FROM shares WHERE model_id = ?", (model_id,))
        return {"ok": True}

    @r.post("/models/{model_id}/restore")
    def undelete(model_id: str, request: Request, user: Writer) -> dict:
        db = conn(request)
        m = own(db, user, model_id, binned=True)
        # Its folder or project may have gone to the bin since: then it comes back one level up.
        folder_id = m["folder_id"] if where.live_folder(db, m["folder_id"]) else None
        project_id = m["project_id"] if where.live_project(db, m["project_id"]) else None
        with db:
            db.execute(
                "UPDATE models SET deleted_at = NULL, binned_by = NULL, folder_id = ?, project_id = ? WHERE id = ?",
                (folder_id, project_id, model_id),
            )
        return summary(own(db, user, model_id))

    @r.post("/models/{model_id}/move")
    def move(model_id: str, body: Move, request: Request, user: Writer) -> dict:
        db = conn(request)
        own(db, user, model_id)
        folder_id, project_id = where.resolve(db, user.id, body.folder_id, body.project_id)
        with db:
            db.execute("UPDATE models SET folder_id = ?, project_id = ? WHERE id = ?", (folder_id, project_id, model_id))
        return summary(own(db, user, model_id))

    @r.get("/models/{model_id}/thumbnail")
    def thumbnail(model_id: str, request: Request, user: CurrentUser) -> Response:
        m = own(conn(request), user, model_id, binned=None)
        return image(m["thumbnail"], "private, max-age=86400")

    # --- Renders (the film strip) -----------------------------------------------------------------------------

    def shot(shot_id: str) -> str:
        if not SHOT.match(shot_id):
            raise HTTPException(404, "There's no render with that name.")
        return shot_id

    @r.get("/models/{model_id}/renders")
    def renders(model_id: str, request: Request, user: CurrentUser) -> dict:
        db = conn(request)
        own(db, user, model_id)
        rows = db.execute("SELECT shot_id, key, modified FROM renders WHERE model_id = ? ORDER BY shot_id", (model_id,))
        base = f"/api/models/{model_id}/renders"
        return {
            "renders": [
                {"shot": x["shot_id"], "key": x["key"], "modified": x["modified"], "url": f"{base}/{x['shot_id']}?k={x['key']}"}
                for x in rows
            ]
        }

    @r.get("/models/{model_id}/renders/{shot_id}")
    def render_picture(model_id: str, shot_id: str, request: Request, user: CurrentUser) -> Response:
        db = conn(request)
        own(db, user, model_id)
        row = db.execute("SELECT image FROM renders WHERE model_id = ? AND shot_id = ?", (model_id, shot(shot_id))).fetchone()
        return image(row["image"] if row else None, "private, max-age=31536000, immutable")

    @r.put("/models/{model_id}/renders/{shot_id}")
    def set_render(model_id: str, shot_id: str, body: RenderPicture, request: Request, user: Writer) -> dict:
        """Keeps a finished render beside the model, replacing the last one of that shot."""
        if not THUMB.match(body.image):
            raise HTTPException(422, "That isn't a picture.")
        db = conn(request)
        own(db, user, model_id)
        limiter.check(user.id)
        with db:
            db.execute(
                "INSERT INTO renders (model_id, shot_id, image, key) VALUES (?, ?, ?, ?)"
                " ON CONFLICT (model_id, shot_id) DO UPDATE SET image = excluded.image, key = excluded.key,"
                " modified = strftime('%Y-%m-%d %H:%M:%f', 'now')",
                (model_id, shot(shot_id), body.image, body.key),
            )
        return {"ok": True}

    @r.delete("/models/{model_id}/renders/{shot_id}")
    def delete_render(model_id: str, shot_id: str, request: Request, user: Writer) -> dict:
        db = conn(request)
        own(db, user, model_id)
        with db:
            db.execute("DELETE FROM renders WHERE model_id = ? AND shot_id = ?", (model_id, shot(shot_id)))
        return {"ok": True}

    # --- Peek (a card's preview in My models) -----------------------------------------------------------------

    @r.get("/models/{model_id}/peek")
    def peek(model_id: str, request: Request, user: CurrentUser) -> dict:
        """What a card's peek shows: the model's facts, its render film strip in strip order, its versions and
        whether it has a share link. Facts saved before they were kept are read from the latest version once."""
        db = conn(request)
        m = own(db, user, model_id)
        known = facts.read(m["facts"])
        if known is None:
            latest = text(db, m, version_row(db, model_id, m["version"])) if m["version"] else "{}"
            stored = facts.facts_text(latest)
            with db:
                db.execute("UPDATE models SET facts = ? WHERE id = ?", (stored, model_id))
            known = json.loads(stored)
        rows = {x["shot_id"]: x for x in db.execute("SELECT shot_id, key FROM renders WHERE model_id = ?", (model_id,))}
        base = f"/api/models/{model_id}/renders"
        strip = [
            {"shot": s["id"], "name": s["name"], "url": f"{base}/{s['id']}?k={rows[s['id']]['key']}"}
            for s in known.get("renders", [])
            if s["id"] in rows
        ]
        share = db.execute("SELECT token FROM shares WHERE model_id = ?", (model_id,)).fetchone()
        pic = db.execute(
            "SELECT number, picture FROM versions WHERE model_id = ? AND picture IS NOT NULL ORDER BY number DESC LIMIT 1",
            (model_id,),
        ).fetchone()
        count = db.execute("SELECT COUNT(*) FROM versions WHERE model_id = ?", (model_id,)).fetchone()[0]
        return {
            **summary(m),
            "facts": known,
            "renders": strip,
            "versions": count,
            "size": db.execute(f"SELECT {chunks.MODEL_BYTES} FROM models m WHERE m.id = ?", (model_id,)).fetchone()[0],
            "shared": share["token"] if share else None,
            # The newest large render: the current version's, or an older one until a save renders a new one.
            "picture": f"/api/models/{model_id}/versions/{pic['number']}/picture?h={tag(pic['picture'])}" if pic else None,
        }

    # --- Versions ---------------------------------------------------------------------------------------------

    @r.get("/models/{model_id}/versions")
    def versions(model_id: str, request: Request, user: CurrentUser) -> dict:
        db = conn(request)
        own(db, user, model_id)
        rows = db.execute("SELECT * FROM versions WHERE model_id = ? ORDER BY number DESC", (model_id,))
        return {"versions": [version_info(model_id, v) for v in rows]}

    @r.get("/models/{model_id}/versions/{n}")
    def get_version(model_id: str, n: int, request: Request, user: CurrentUser) -> dict:
        db = conn(request)
        m = own(db, user, model_id)
        v = version_row(db, model_id, n)
        return {**full(db, m, v), **version_info(model_id, v)}

    @r.patch("/models/{model_id}/versions/{n}")
    def note(model_id: str, n: int, body: Note, request: Request, user: Writer) -> dict:
        db = conn(request)
        own(db, user, model_id)
        version_row(db, model_id, n)
        with db:
            db.execute("UPDATE versions SET note = ? WHERE model_id = ? AND number = ?", (body.note or None, model_id, n))
        return version_info(model_id, version_row(db, model_id, n))

    @r.post("/models/{model_id}/versions/{n}/restore")
    def restore(model_id: str, n: int, request: Request, user: Writer) -> dict:
        db = conn(request)
        m = own(db, user, model_id)
        v = version_row(db, model_id, n)
        # The restored version shares its pieces with the old one, so it costs about a manifest.
        write_check(db, user, v["size"], len(v["bcad_json"]))
        latest = m["version"] + 1
        with db:
            add_version(db, user.id, model_id, latest, text(db, m, v), f"Restored version {n}")
        return {"version": latest}

    @r.put("/models/{model_id}/versions/{n}/thumbnail")
    def set_thumbnail(model_id: str, n: int, body: Thumbnail, request: Request, user: Writer) -> dict:
        """Replaces a version's picture: the editor saves at once, then sends a rendered one when it is ready."""
        if not THUMB.match(body.thumbnail) or (body.picture is not None and not THUMB.match(body.picture)):
            raise HTTPException(422, "That isn't a picture.")
        db = conn(request)
        m = own(db, user, model_id)
        version_row(db, model_id, n)
        limiter.check(user.id)
        with db:
            db.execute(
                "UPDATE versions SET thumbnail = ?, picture = ? WHERE model_id = ? AND number = ?",
                (body.thumbnail, body.picture, model_id, n),
            )
            if body.picture:
                # Only the newest large picture is kept: the peek shows one, and they are big.
                db.execute("UPDATE versions SET picture = NULL WHERE model_id = ? AND number < ?", (model_id, n))
            if n == m["version"]:
                db.execute("UPDATE models SET thumbnail = ? WHERE id = ?", (body.thumbnail, model_id))
        return summary(own(db, user, model_id))

    @r.get("/models/{model_id}/versions/{n}/picture")
    def version_picture(model_id: str, n: int, request: Request, user: CurrentUser) -> Response:
        db = conn(request)
        own(db, user, model_id)
        return image(version_row(db, model_id, n)["picture"], "private, max-age=31536000, immutable")

    @r.get("/models/{model_id}/versions/{n}/thumbnail")
    def version_thumbnail(model_id: str, n: int, request: Request, user: CurrentUser) -> Response:
        db = conn(request)
        own(db, user, model_id)
        return image(version_row(db, model_id, n)["thumbnail"], "private, max-age=31536000, immutable")

    # --- Sharing (#92) ----------------------------------------------------------------------------------------

    @r.post("/models/{model_id}/share")
    def share(model_id: str, request: Request, user: Writer) -> dict:
        db = conn(request)
        own(db, user, model_id)
        row = db.execute("SELECT token FROM shares WHERE model_id = ?", (model_id,)).fetchone()
        if row:
            return {"token": row["token"]}
        token = secrets.token_urlsafe(16)[:22]
        with db:
            db.execute("INSERT INTO shares (token, model_id) VALUES (?, ?)", (token, model_id))
        return {"token": token}

    @r.delete("/models/{model_id}/share")
    def unshare(model_id: str, request: Request, user: Writer) -> dict:
        db = conn(request)
        own(db, user, model_id)
        with db:
            db.execute("DELETE FROM shares WHERE model_id = ?", (model_id,))
            # No link, no community card: taking the link away takes back the suggestion too.
            db.execute("DELETE FROM community WHERE model_id = ?", (model_id,))
        return {"ok": True}

    def shared_model(db: sqlite3.Connection, token: str) -> sqlite3.Row:
        row = db.execute(
            "SELECT m.*, u.name AS owner FROM shares s JOIN models m ON m.id = s.model_id JOIN accounts u ON u.id = m.user_id "
            "WHERE s.token = ? AND m.deleted_at IS NULL "
            "AND (s.expires IS NULL OR s.expires > strftime('%Y-%m-%d %H:%M:%f', 'now'))",
            (token,),
        ).fetchone()
        if not row:
            raise HTTPException(404, "This link isn't active any more.")
        return row

    @r.get("/shared/{token}")
    def shared(token: str, request: Request, response: Response) -> dict:
        db = conn(request)
        m = shared_model(db, token)
        v = version_row(db, m["id"], m["version"])
        response.headers["Cache-Control"] = "private, no-store"
        return {
            "name": m["name"],
            "owner": m["owner"],
            "version": m["version"],
            "modified": m["modified"],
            "bcad": text(db, m, v),
            "thumbnail": f"/api/shared/{token}/thumbnail" if m["thumbnail"] else None,
        }

    @r.get("/shared/{token}/thumbnail")
    def shared_thumbnail(token: str, request: Request) -> Response:
        return image(shared_model(conn(request), token)["thumbnail"], "private, no-store")

    @r.get("/shared/{token}/blobs/{h}")
    def shared_blob(token: str, h: str, request: Request) -> Response:
        """A file the shared model imports, so the viewer can rebuild it without a session."""
        m = shared_model(conn(request), token)
        return send_blob(request, m["user_id"], h, "private, no-store")

    # --- Blobs ------------------------------------------------------------------------------------------------

    def blob_hash(h: str) -> str:
        if not HASH.match(h):
            raise HTTPException(404, "That file isn't here.")
        return h

    @r.put("/blobs/{h}")
    async def put_blob(h: str, request: Request, user: Writer) -> dict:
        h = blob_hash(h)
        check_size(request)
        db = conn(request)
        if db.execute("SELECT 1 FROM blobs WHERE hash = ? AND user_id = ?", (h, user.id)).fetchone():
            return {"hash": h, "stored": False}
        data = await request.body()
        write_check(db, user, len(data))
        mime = request.headers.get("content-type", "application/octet-stream").split(";")[0][:100]
        request.app.state.blobs.write(user.id, h, data)
        with db:
            db.execute(
                "INSERT OR REPLACE INTO blobs (hash, user_id, size, mime) VALUES (?, ?, ?, ?)", (h, user.id, len(data), mime)
            )
        return {"hash": h, "stored": True}

    def send_blob(request: Request, user_id: int, h: str, cache: str) -> Response:
        h = blob_hash(h)
        row = conn(request).execute("SELECT mime FROM blobs WHERE hash = ? AND user_id = ?", (h, user_id)).fetchone()
        path = request.app.state.blobs.path(user_id, h)
        if not row or not path.is_file():
            raise HTTPException(404, "That file isn't here.")
        headers = {"Cache-Control": cache}
        if request.method == "HEAD":
            headers["Content-Length"] = str(path.stat().st_size)
            return Response(b"", media_type=row["mime"], headers=headers)
        return Response(path.read_bytes(), media_type=row["mime"], headers=headers)

    @r.head("/blobs/{h}", include_in_schema=False)
    @r.get("/blobs/{h}")
    def get_blob(h: str, request: Request, user: CurrentUser) -> Response:
        return send_blob(request, user.id, h, "private, max-age=31536000, immutable")

    # --- Usage ------------------------------------------------------------------------------------------------

    @r.get("/me/usage")
    def usage(request: Request, user: CurrentUser) -> dict:
        db = conn(request)
        models = db.execute("SELECT COUNT(*) FROM models WHERE user_id = ? AND deleted_at IS NULL", (user.id,)).fetchone()[0]
        return {"models": models, "bytes": used(db, user.id), "quota": quota}

    return r
