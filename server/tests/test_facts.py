import json

from conftest import BCAD

from bettercad.facts import VERSION, facts_of, facts_text, read


def model(**doc) -> str:
    data = json.loads(BCAD)
    data["document"] = {"features": [], **doc}
    return json.dumps(data)


ROVER = model(
    features=[
        {"id": "s1", "type": "sketch", "name": "Sketch 1"},
        {"id": "e1", "type": "extrude", "name": "Extrude 1"},
        {"id": "c1", "type": "link", "name": "Chassis", "parts": []},
        {"id": "c2", "type": "link", "name": "Wheel", "parts": [], "parent": "c1"},
        {"id": "c3", "type": "link", "name": "Gone", "parts": [], "suppressed": True},
        {"id": "c4", "type": "link", "name": "Orphan", "parts": [], "parent": "c3"},
        {"id": "j1", "type": "joint", "name": "Joint 1"},
        {"id": "m1", "type": "model", "name": "", "source": {"kind": "account", "id": "x", "version": 1, "name": "Servo"}},
    ],
    looks={"c1": {"name": "Rover body"}},
    owners={"m1": "c1"},
    params=[{"name": "w", "expr": "5"}],
    drawings=[{"id": "d1"}],
    renders=[{"id": "r2", "name": "Front"}, {"id": "r1", "name": ""}],
    print={"printer": "bambu-a1", "material": "pla"},
    electronics={"parts": [{}, {}], "defs": {}, "sheets": []},
)


def test_reads_components_counts_and_renders():
    f = facts_of(json.loads(ROVER))
    assert f["v"] == VERSION
    assert f["components"] == [
        {"id": "c1", "name": "Rover body"},
        {"id": "c2", "name": "Wheel", "parent": "c1"},
        {"id": "c4", "name": "Orphan"},
        {"id": "m1", "name": "Servo", "parent": "c1", "inserted": True},
    ]
    assert f["component_count"] == 4
    assert (f["steps"], f["sketches"], f["joints"], f["params"], f["drawings"], f["electronics"]) == (7, 1, 1, 1, 1, 2)
    assert f["renders"] == [{"id": "r2", "name": "Front"}, {"id": "r1", "name": "Render"}]
    assert (f["printer"], f["material"]) == ("bambu-a1", "pla")


def test_anything_odd_counts_as_none():
    for odd in ["[]", "1", '{"document": 3}', '{"document": {"features": [1, null, {"type": "link"}]}}', "nope"]:
        f = json.loads(facts_text(odd))
        assert f["components"] == [] and f["steps"] <= 1 and f["renders"] == []


def test_stored_facts_of_an_older_version_are_read_again():
    assert read(None) is None and read("bad") is None
    assert read(json.dumps({"v": VERSION - 1})) is None
    assert read(facts_text(ROVER))["component_count"] == 4
