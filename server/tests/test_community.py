from conftest import sign_up
from test_models import create


def test_a_suggestion_shows_on_the_welcome_card_only_once_an_admin_approves_it(make_client):
    with (
        make_client(admin_emails="kev@example.com") as ada,
        make_client(admin_emails="kev@example.com") as kev,
        make_client() as anon,
    ):
        sign_up(ada, "ada@example.com", "ada")
        model = create(ada, "Rover base")
        assert ada.get(f"/api/models/{model['id']}/community").json() == {"state": None}

        # Suggesting shares the model by link.
        r = ada.put(f"/api/models/{model['id']}/community", json={"suggest": True})
        assert r.status_code == 200, r.text
        token = r.json()["token"]
        assert r.json()["state"] == "suggested" and token
        assert ada.post(f"/api/models/{model['id']}/share").json()["token"] == token
        assert anon.get("/api/community").json() == {"projects": []}

        # Only an admin decides.
        assert ada.get("/api/admin/community").status_code == 403
        assert ada.post(f"/api/admin/community/{model['id']}", json={"state": "approved"}).status_code == 403
        sign_up(kev)
        listed = kev.get("/api/admin/community").json()["projects"]
        assert [(p["name"], p["maker"], p["state"], p["token"]) for p in listed] == [("Rover base", "ada", "suggested", token)]
        assert kev.post(f"/api/admin/community/{model['id']}", json={"state": "maybe"}).status_code == 422
        assert kev.post("/api/admin/community/nope", json={"state": "approved"}).status_code == 404
        assert kev.post(f"/api/admin/community/{model['id']}", json={"state": "approved"}).status_code == 200

        projects = anon.get("/api/community").json()["projects"]
        assert [(p["id"], p["name"], p["maker"], p["token"]) for p in projects] == [(model["id"], "Rover base", "ada", token)]
        # Suggesting again keeps an approved model approved.
        assert ada.put(f"/api/models/{model['id']}/community", json={"suggest": True}).json()["state"] == "approved"


def test_taking_the_link_away_or_the_suggestion_back_takes_it_off_the_card(make_client):
    with make_client(admin_emails="kev@example.com") as kev, make_client() as anon:
        sign_up(kev)
        a = create(kev, "A")
        b = create(kev, "B")
        for m in (a, b):
            kev.put(f"/api/models/{m['id']}/community", json={"suggest": True})
            kev.post(f"/api/admin/community/{m['id']}", json={"state": "approved"})
        assert {p["name"] for p in anon.get("/api/community").json()["projects"]} == {"A", "B"}

        kev.delete(f"/api/models/{a['id']}/share")
        assert kev.get(f"/api/models/{a['id']}/community").json() == {"state": None}
        kev.put(f"/api/models/{b['id']}/community", json={"suggest": False})
        assert anon.get("/api/community").json() == {"projects": []}


def test_a_no_can_be_asked_again(make_client):
    with make_client(admin_emails="kev@example.com") as kev:
        sign_up(kev)
        m = create(kev, "A")
        kev.put(f"/api/models/{m['id']}/community", json={"suggest": True})
        kev.post(f"/api/admin/community/{m['id']}", json={"state": "rejected"})
        assert kev.get(f"/api/models/{m['id']}/community").json() == {"state": "rejected"}
        assert kev.put(f"/api/models/{m['id']}/community", json={"suggest": True}).json()["state"] == "suggested"


def test_only_your_own_models(make_client):
    with make_client() as a, make_client() as b:
        sign_up(a, "a@example.com", "alice")
        sign_up(b, "b@example.com", "bob")
        m = create(a, "A")
        assert b.put(f"/api/models/{m['id']}/community", json={"suggest": True}).status_code == 404
        assert b.get(f"/api/models/{m['id']}/community").status_code == 404
