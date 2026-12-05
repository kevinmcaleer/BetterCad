"""What a saved model holds, read from its .bcad without building it: the facts a card's peek in My models shows.

Components are the document's link steps (#171) and inserted models (#480), each under the component the browser
shows it in. Counts are of steps on the timeline, suppressed ones left out. Bump VERSION when what's read changes,
so stored facts are read again the next time a model is peeked at.
"""

import json
from typing import Any

VERSION = 1
# A peek lists the first few; the count says how many there are.
MAX_COMPONENTS = 200


def _named(x: Any) -> str:
    return x.strip()[:120] if isinstance(x, str) and x.strip() else ""


def facts_of(data: Any) -> dict:
    """The facts of a parsed .bcad file (or a bare older document). Anything it can't read counts as none."""
    doc = data.get("document", data) if isinstance(data, dict) else {}
    if not isinstance(doc, dict):
        doc = {}
    features = [f for f in doc.get("features") or [] if isinstance(f, dict) and not f.get("suppressed")]
    owners = doc.get("owners") if isinstance(doc.get("owners"), dict) else {}
    looks = doc.get("looks") if isinstance(doc.get("looks"), dict) else {}

    def kind(t: str) -> list[dict]:
        return [f for f in features if f.get("type") == t]

    components: list[dict] = []
    for f in features:
        t = f.get("type")
        if t not in ("link", "model") or not isinstance(f.get("id"), str):
            continue
        fid = f["id"]
        parent = owners[fid] if fid in owners else (f.get("parent") if t == "link" else f.get("component"))
        look = looks.get(fid) if isinstance(looks.get(fid), dict) else {}
        name = _named(look.get("name")) or _named(f.get("name"))
        if t == "model":
            source = f.get("source") if isinstance(f.get("source"), dict) else {}
            name = name or _named(source.get("name")) or "Inserted model"
        c: dict = {"id": fid, "name": name or "Component"}
        if isinstance(parent, str) and parent:
            c["parent"] = parent
        if t == "model":
            c["inserted"] = True
        components.append(c)
    # A parent that isn't a component any more (deleted, suppressed) leaves its children at the top.
    ids = {c["id"] for c in components}
    for c in components:
        if c.get("parent") not in ids:
            c.pop("parent", None)

    shots = [s for s in doc.get("renders") or [] if isinstance(s, dict) and isinstance(s.get("id"), str)]
    print_ = doc.get("print") if isinstance(doc.get("print"), dict) else {}
    electronics = doc.get("electronics") if isinstance(doc.get("electronics"), dict) else {}
    parts = electronics.get("parts") or []

    return {
        "v": VERSION,
        "components": components[:MAX_COMPONENTS],
        "component_count": len(components),
        "steps": len(features),
        "sketches": len(kind("sketch")),
        "joints": len(kind("joint")),
        "params": len([p for p in doc.get("params") or [] if isinstance(p, dict)]),
        "drawings": len([d for d in doc.get("drawings") or [] if isinstance(d, dict)]),
        "electronics": len(parts) if isinstance(parts, list) else 0,
        "renders": [{"id": s["id"], "name": _named(s.get("name")) or "Render"} for s in shots],
        "printer": _named(print_.get("printer")) or None,
        "material": _named(print_.get("material")) or None,
    }


def facts_text(bcad: str) -> str:
    """The facts of .bcad text, as stored in models.facts."""
    try:
        data = json.loads(bcad)
    except ValueError:
        data = {}
    return json.dumps(facts_of(data), separators=(",", ":"))


def read(stored: str | None) -> dict | None:
    """Stored facts, or None when there are none or they were read by an older VERSION."""
    if not stored:
        return None
    try:
        f = json.loads(stored)
    except ValueError:
        return None
    return f if isinstance(f, dict) and f.get("v") == VERSION else None
