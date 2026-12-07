"""Ask AI keys: a person's own AI provider key, kept with their account when they choose to.

Ask AI runs in the browser with the person's own key (bring your own key). Ticking "Save to my kevsrobots account"
keeps it here so any browser they sign in on can use it. The key is encrypted at rest with AES-GCM under a key derived
from SECRET_KEY, bound to the account and provider; only its owner can read it back, and Remove deletes it. If
SECRET_KEY changes, saved keys can't be read and are dropped, so the person is asked for theirs again.
"""

import hashlib
import os
import sqlite3

from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, Field

from .auth import CurrentUser, Writer, conn

PROVIDERS = ("anthropic", "openai", "gemini")


class SavedKey(BaseModel):
    key: str = Field(min_length=8, max_length=512, pattern=r"^\S+$")


def _cipher(request: Request) -> AESGCM:
    secret: str = request.app.state.secret
    return AESGCM(hashlib.sha256(b"bettercad ai keys\0" + secret.encode()).digest())


def _aad(user_id: int, provider: str) -> bytes:
    return f"{user_id}:{provider}".encode()


def seal(request: Request, user_id: int, provider: str, key: str) -> bytes:
    nonce = os.urandom(12)
    return nonce + _cipher(request).encrypt(nonce, key.encode(), _aad(user_id, provider))


def unseal(request: Request, user_id: int, provider: str, blob: bytes) -> str | None:
    try:
        return _cipher(request).decrypt(blob[:12], blob[12:], _aad(user_id, provider)).decode()
    except (InvalidTag, ValueError):
        return None


def router() -> APIRouter:
    r = APIRouter(prefix="/api/ai/keys", tags=["ai"])

    def check(provider: str) -> None:
        if provider not in PROVIDERS:
            raise HTTPException(404, "Ask AI doesn't know that AI.")

    @r.get("")
    def list_keys(request: Request, user: CurrentUser) -> dict:
        db = conn(request)
        sql = "SELECT provider, secret, modified FROM ai_keys WHERE user_id = ?"
        rows: list[sqlite3.Row] = db.execute(sql, (user.id,)).fetchall()
        keys: dict[str, dict] = {}
        lost = []
        for row in rows:
            key = unseal(request, user.id, row["provider"], bytes(row["secret"]))
            if key is None:
                lost.append(row["provider"])
            else:
                keys[row["provider"]] = {"key": key, "modified": row["modified"]}
        if lost:
            with db:
                db.executemany("DELETE FROM ai_keys WHERE user_id = ? AND provider = ?", [(user.id, p) for p in lost])
        return {"keys": keys}

    @r.put("/{provider}")
    def save(provider: str, body: SavedKey, request: Request, user: Writer) -> dict:
        check(provider)
        db = conn(request)
        with db:
            db.execute(
                "INSERT INTO ai_keys (user_id, provider, secret) VALUES (?, ?, ?) "
                "ON CONFLICT (user_id, provider) DO UPDATE SET secret = excluded.secret, "
                "modified = strftime('%Y-%m-%d %H:%M:%f', 'now')",
                (user.id, provider, seal(request, user.id, provider, body.key)),
            )
        return {"ok": True}

    @r.delete("/{provider}")
    def remove(provider: str, request: Request, user: Writer) -> dict:
        check(provider)
        db = conn(request)
        with db:
            db.execute("DELETE FROM ai_keys WHERE user_id = ? AND provider = ?", (user.id, provider))
        return {"ok": True}

    return r
