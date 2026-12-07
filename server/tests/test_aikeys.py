import sqlite3

from conftest import sign_up

KEY = {"key": "sk-ant-api03-secret"}


def test_keys_need_a_session_and_the_csrf_token(make_client, user):
    with make_client() as client:
        assert client.get("/api/ai/keys").status_code == 401
        assert client.put("/api/ai/keys/anthropic", json=KEY).status_code == 401
    del user.headers["X-CSRF-Token"]
    assert user.put("/api/ai/keys/anthropic", json=KEY).status_code == 403


def test_save_load_replace_and_remove(user):
    assert user.get("/api/ai/keys").json() == {"keys": {}}
    assert user.put("/api/ai/keys/anthropic", json=KEY).json() == {"ok": True}
    assert user.get("/api/ai/keys").json()["keys"]["anthropic"]["key"] == KEY["key"]
    user.put("/api/ai/keys/anthropic", json={"key": "sk-ant-new-one"})
    user.put("/api/ai/keys/gemini", json={"key": "AIza-gemini-key"})
    keys = user.get("/api/ai/keys").json()["keys"]
    assert {p: k["key"] for p, k in keys.items()} == {"anthropic": "sk-ant-new-one", "gemini": "AIza-gemini-key"}
    assert user.delete("/api/ai/keys/anthropic").json() == {"ok": True}
    assert list(user.get("/api/ai/keys").json()["keys"]) == ["gemini"]


def test_the_key_is_encrypted_at_rest(user, tmp_path):
    user.put("/api/ai/keys/openai", json={"key": "sk-proj-plaintext-check"})
    db = sqlite3.connect(next(tmp_path.glob("*.db")))
    (blob,) = db.execute("SELECT secret FROM ai_keys").fetchone()
    assert b"plaintext-check" not in bytes(blob)


def test_people_only_see_their_own_keys(make_client):
    with make_client() as a, make_client() as b:
        sign_up(a, "a@example.com", "alice")
        sign_up(b, "b@example.com", "bob")
        a.put("/api/ai/keys/anthropic", json=KEY)
        assert b.get("/api/ai/keys").json() == {"keys": {}}
        b.delete("/api/ai/keys/anthropic")
        assert a.get("/api/ai/keys").json()["keys"]["anthropic"]["key"] == KEY["key"]


def test_a_new_secret_key_drops_keys_it_cannot_read(make_client):
    with make_client(secret_key="first") as a:
        sign_up(a)
        a.put("/api/ai/keys/anthropic", json=KEY)
    with make_client(secret_key="second") as b:
        sign_up(b)
        assert b.get("/api/ai/keys").json() == {"keys": {}}


def test_refuses_unknown_ais_and_bad_keys(user):
    assert user.put("/api/ai/keys/skynet", json=KEY).status_code == 404
    assert user.put("/api/ai/keys/openai", json={"key": "short"}).status_code == 422
    assert user.put("/api/ai/keys/openai", json={"key": "has a space in it"}).status_code == 422
