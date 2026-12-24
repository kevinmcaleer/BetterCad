"""The page Snakie opens to send a robot straight into the editor.

The editor's own pages are cross-origin isolated for the kernel's threads, which also cuts them off from the page that
opened them. This one is not isolated, so Snakie can hand it a .zip with ``postMessage``. It keeps the file in this
browser (web/src/robot/handoff.ts reads it back) and goes on to the editor. Nothing is sent to the server.

It is under ``/api/`` because the service worker never answers those paths, so it works for someone whose installed
copy is older than the page.
"""

import json
import secrets

from fastapi import APIRouter
from fastapi.responses import HTMLResponse

# The web app, and the page the desktop app serves on this computer while it sends (any free port).
SENDERS = r"^(https://app\.snakie\.org|http://(127\.0\.0\.1|localhost)(:\d+)?)$"
MAX_BYTES = 200 * 1024 * 1024

PAGE = """<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>Opening your robot · BetterCad</title>
<style nonce="NONCE">
:root { color-scheme: light dark }
body { font: 15px/1.5 "Plus Jakarta Sans", system-ui, sans-serif; max-width: 60ch; margin: 20vh auto; padding: 0 16px }
h1 { font-size: 20px }
</style></head>
<body><main><h1 id="title">Opening your robot</h1><p id="line" role="status">Waiting for Snakie to send it.</p>
<p><a href="/">Go to BetterCad</a></p></main>
<script nonce="NONCE">
(function () {
  var from = window.opener;
  var senders = new RegExp(SENDERS_JS);
  var taken = false;
  function say(title, line) {
    document.getElementById("title").textContent = title;
    document.getElementById("line").textContent = line;
  }
  function lost() {
    say("Your robot didn't arrive",
      "Go back to Snakie and send it again, or save the robot file there and open it in BetterCad.");
  }
  if (!from) return lost();
  var wait = setTimeout(lost, 60000);
  addEventListener("message", function (e) {
    var d = e.data;
    if (taken || e.source !== from || !senders.test(e.origin) || !d || d.type !== "snakie:robot") return;
    if (!(d.zip instanceof ArrayBuffer) || !d.zip.byteLength || d.zip.byteLength > MAX_BYTES) return lost();
    taken = true;
    clearTimeout(wait);
    function failed() {
      taken = false;
      from.postMessage({ type: "bettercad:failed" }, e.origin);
      say("Your robot can't be kept in this browser", "Save the robot file in Snakie, then open it in BetterCad.");
    }
    var open;
    try { open = indexedDB.open("bettercad-handoff", 1); } catch (err) { return failed(); }
    open.onupgradeneeded = function () { open.result.createObjectStore("robots"); };
    open.onerror = failed;
    open.onsuccess = function () {
      var tx = open.result.transaction("robots", "readwrite");
      tx.objectStore("robots").put({ name: String(d.name || "Robot").slice(0, 200), zip: d.zip }, "latest");
      tx.onerror = tx.onabort = failed;
      tx.oncomplete = function () {
        open.result.close();
        from.postMessage({ type: "bettercad:received" }, e.origin);
        location.replace("/#/robot");
      };
    };
  });
  // Says only that the page is ready, so it can go to whoever opened it.
  from.postMessage({ type: "bettercad:ready" }, "*");
})();
</script></body></html>"""


def router() -> APIRouter:
    r = APIRouter()

    @r.get("/api/receive", include_in_schema=False)
    def receive() -> HTMLResponse:
        nonce = secrets.token_urlsafe(16)
        page = PAGE.replace("SENDERS_JS", json.dumps(SENDERS)).replace("MAX_BYTES", str(MAX_BYTES)).replace("NONCE", nonce)
        only = f"'nonce-{nonce}'"
        return HTMLResponse(
            page,
            headers={
                "Cache-Control": "no-store",
                "Cross-Origin-Opener-Policy": "unsafe-none",
                "Cross-Origin-Embedder-Policy": "unsafe-none",
                "Content-Security-Policy": f"default-src 'none'; style-src {only}; script-src {only}; frame-ancestors 'none'",
            },
        )

    return r
