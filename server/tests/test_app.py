import sqlite3

import pytest

from bettercad import db, receive
from bettercad.settings import Settings


def test_health(make_client):
    with make_client() as client:
        r = client.get("/api/health")
    assert r.status_code == 200
    assert r.json() == {"ok": True, "version": "test"}
    assert r.headers["Cross-Origin-Opener-Policy"] == "same-origin"
    assert r.headers["Cross-Origin-Embedder-Policy"] == "require-corp"


def test_unknown_api_path_is_json_404(make_client):
    with make_client() as client:
        r = client.get("/api/nope")
    assert r.status_code == 404
    assert r.json() == {"detail": "BetterCad has been updated. Reload the page to get the new version."}


def test_serves_web_app_with_fallback(make_client, tmp_path):
    dist = tmp_path / "dist"
    (dist / "assets").mkdir(parents=True)
    (dist / "index.html").write_text("<!doctype html><title>BetterCad</title>")
    (dist / "assets" / "app-abc.js").write_text("console.log(1)")
    with make_client(web_dist=dist) as client:
        assert "BetterCad" in client.get("/").text
        deep = client.get("/models/123")
        assert "BetterCad" in deep.text
        assert deep.headers["Cache-Control"] == "no-cache"
        asset = client.get("/assets/app-abc.js")
        assert asset.headers["Cache-Control"].startswith("public, max-age=31536000")
        assert "BetterCad" in client.get("/../../etc/passwd").text


def test_script_sandbox_worker_gets_no_network(make_client, tmp_path):
    # The worker scripts run in (#764) may not reach the network; other files keep the usual headers.
    dist = tmp_path / "dist"
    (dist / "assets").mkdir(parents=True)
    (dist / "index.html").write_text("<!doctype html>")
    (dist / "assets" / "script.worker-abc.js").write_text("1")
    (dist / "assets" / "app-abc.js").write_text("1")
    with make_client(web_dist=dist) as client:
        csp = client.get("/assets/script.worker-abc.js").headers["Content-Security-Policy"]
        assert "connect-src 'none'" in csp and "default-src 'none'" in csp
        assert "Content-Security-Policy" not in client.get("/assets/app-abc.js").headers


def test_production_needs_secret_key(tmp_path):
    with pytest.raises(RuntimeError, match="SECRET_KEY"):
        Settings(env="production", data_dir=tmp_path).check()
    Settings(env="production", secret_key="x", data_dir=tmp_path).check()


def test_database_is_wal_and_migrated_once(tmp_path):
    conn = db.connect(tmp_path / "t.db")
    assert conn.execute("PRAGMA journal_mode").fetchone()[0] == "wal"
    assert conn.execute("PRAGMA foreign_keys").fetchone()[0] == 1
    assert db.migrate(conn) == [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19]
    assert db.migrate(conn) == []
    assert conn.execute("SELECT name FROM sqlite_master WHERE name='meta'").fetchone()
    conn.close()
    assert isinstance(sqlite3.connect(tmp_path / "t.db"), sqlite3.Connection)


def test_holodeck_theme_becomes_holoroom(tmp_path):
    conn = db.connect(tmp_path / "t.db")
    db.migrate(conn)
    # An account saved before the rename, with migration 7 not yet run.
    with conn:
        conn.execute("DELETE FROM schema_version WHERE version = 7")
        conn.execute("INSERT INTO accounts (id, name, theme) VALUES (1, 'Kev', 'holodeck'), (2, 'Ann', 'dark')")
    assert db.migrate(conn) == [7]
    themes = dict(conn.execute("SELECT name, theme FROM accounts").fetchall())
    assert themes == {"Kev": "holoroom", "Ann": "dark"}
    conn.close()


def test_serves_a_gzipped_file_of_its_own_as_bytes(make_client, tmp_path):
    """The Fusion reader (#1051) ships as name-hash.gz: the app inflates it, so it goes as is, with its length."""
    import gzip

    dist = tmp_path / "dist"
    (dist / "assets").mkdir(parents=True)
    (dist / "index.html").write_text("<!doctype html>")
    body = gzip.compress(b"\0asm" + b"x" * 100)
    (dist / "assets" / "reader.wasm-abc.gz").write_bytes(body)
    with make_client(web_dist=dist) as client:
        r = client.get("/assets/reader.wasm-abc.gz", headers={"Accept-Encoding": "gzip, br"})
        assert "Content-Encoding" not in r.headers
        assert r.headers["Content-Type"] == "application/octet-stream"
        assert r.headers["Content-Length"] == str(len(body))
        assert r.content == body


def test_serves_precompressed_assets(make_client, tmp_path):
    import gzip

    dist = tmp_path / "dist"
    (dist / "assets").mkdir(parents=True)
    (dist / "index.html").write_text("<!doctype html>")
    (dist / "assets" / "k-abc.wasm").write_bytes(b"\0asm" + b"x" * 100)
    (dist / "assets" / "k-abc.wasm.gz").write_bytes(gzip.compress(b"\0asm" + b"x" * 100))
    with make_client(web_dist=dist) as client:
        zipped = client.get("/assets/k-abc.wasm", headers={"Accept-Encoding": "gzip"})
        assert zipped.headers["Content-Encoding"] == "gzip"
        assert zipped.headers["Content-Type"] == "application/wasm"
        assert zipped.content == b"\0asm" + b"x" * 100
        plain = client.get("/assets/k-abc.wasm", headers={"Accept-Encoding": "identity"})
        assert "Content-Encoding" not in plain.headers
        assert plain.headers["Content-Type"] == "application/wasm"


def test_prefers_brotli_when_the_browser_takes_it(make_client, tmp_path):
    import gzip

    dist = tmp_path / "dist"
    (dist / "assets").mkdir(parents=True)
    (dist / "index.html").write_text("<!doctype html>")
    (dist / "assets" / "app-abc.js").write_text("console.log(1)")
    (dist / "assets" / "app-abc.js.gz").write_bytes(gzip.compress(b"console.log(1)"))
    (dist / "assets" / "app-abc.js.br").write_bytes(b"BROTLI")
    with make_client(web_dist=dist) as client:
        with client.stream("GET", "/assets/app-abc.js", headers={"Accept-Encoding": "gzip, deflate, br"}) as r:
            assert r.headers["Content-Encoding"] == "br"
            assert r.headers["Content-Type"].startswith("text/javascript")
            assert b"".join(r.iter_raw()) == b"BROTLI"
        assert client.get("/assets/app-abc.js", headers={"Accept-Encoding": "gzip"}).headers["Content-Encoding"] == "gzip"


def test_receive_page_can_talk_to_snakie(make_client):
    # Snakie hands a robot over with postMessage, which an isolated page can't take.
    with make_client() as client:
        r = client.get("/api/receive")
    assert r.status_code == 200
    assert r.headers["Cross-Origin-Opener-Policy"] == "unsafe-none"
    assert r.headers["Cross-Origin-Embedder-Policy"] == "unsafe-none"
    csp = r.headers["Content-Security-Policy"]
    nonce = csp.split("script-src 'nonce-")[1].split("'")[0]
    assert "default-src 'none'" in csp and "frame-ancestors 'none'" in csp
    assert f'<script nonce="{nonce}">' in r.text
    assert "SENDERS_JS" not in r.text and "MAX_BYTES" not in r.text


@pytest.mark.parametrize(
    ("origin", "ok"),
    [
        ("https://app.snakie.org", True),
        ("http://127.0.0.1:53211", True),
        ("https://app.snakie.org.evil.com", False),
        ("https://appxsnakie.org", False),
        ("http://192.168.0.4:80", False),
    ],
)
def test_receive_takes_robots_only_from_snakie(origin, ok):
    import re

    assert bool(re.match(receive.SENDERS, origin)) is ok
