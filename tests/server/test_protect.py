"""Protected pages over HTTP (/api/protect) and in the proposal flow (/api/proposals, /api/review/deck), on the temp
kb repo of the proposals tests (nothing real is read or written)."""
from unittest import mock

import pytest
from fastapi.testclient import TestClient

from kb_distillery.ops import protect as ops_protect
from kb_distillery.server.app import create_app
from kb_distillery.server.models.proposals import Proposal, ProposalList
from kb_distillery.server.models.protect import ProtectList, ProtectStep
from kb_distillery.services import favorites as fav_svc
from tests.proposals.conftest import kb, read  # noqa: F401  (the fixture)

LOOPBACK = {"Origin": "http://127.0.0.1:8765"}


@pytest.fixture
def client(kb):  # noqa: F811
    with mock.patch.object(fav_svc, "DEFAULT_ROOT", kb), TestClient(create_app()) as c:
        yield c


def _typo(client, kb, slug="alpha", **extra):  # noqa: F811
    new = read(kb, slug).replace("is strong.", "is strng.")
    body = {"title": "Typo", "producer": {"kind": "lint"}, "ops": [{"kind": "edit_page", "slug": slug, "new_text": new}], **extra}
    r = client.post("/api/proposals", json=body, headers=LOOPBACK)
    assert r.status_code == 200, r.text
    return Proposal.model_validate(r.json())


def test_list_and_set_over_http(client, kb):  # noqa: F811
    assert ProtectList.model_validate(client.get("/api/protect").json()).pages == {}
    r = client.post("/api/protect", json={"slug": "beta", "level": "content"}, headers=LOOPBACK)
    step = ProtectStep.model_validate(r.json())
    assert r.status_code == 200 and step.ok and step.version.startswith("kb-")
    assert client.get("/api/protect").json() == {"pages": {"beta": "content"}}
    again = ProtectStep.model_validate(client.post("/api/protect", json={"slug": "beta", "level": "content"}, headers=LOOPBACK).json())
    assert again.ok is False and again.reason == "already"
    assert client.post("/api/protect", json={"slug": "nope", "level": "content"}, headers=LOOPBACK).status_code == 404
    assert client.post("/api/protect", json={"slug": "beta", "level": "all"}, headers=LOOPBACK).status_code == 422


def test_read_only_refuses_the_write(client, kb, monkeypatch):  # noqa: F811
    monkeypatch.setenv(fav_svc.READ_ONLY_ENV, "1")
    r = client.post("/api/protect", json={"slug": "beta", "level": "content"}, headers=LOOPBACK)
    assert r.status_code == 405 and "protection" in r.json()["error"]


def test_a_protected_page_is_never_premarked_or_auto_applied(client, kb):  # noqa: F811
    ops_protect.set_level("alpha", "content", root=kb)
    p = _typo(client, kb, auto=True)                    # a typo is an auto-apply class
    h = p.hunks[0]
    assert p.status == "open" and p.protected == {"alpha": "content"} and h.needs_owner is True
    assert h.id not in p.decisions                       # no suggested accept
    row = ProposalList.model_validate(client.get("/api/proposals").json()).proposals[0]
    assert row.tiers == {"auto_apply": 0, "review": 0, "explicit": 1} and row.protected == {"alpha": "content"}

    card = client.get("/api/review/deck").json()["cards"][0]
    assert card["tier"] == "explicit" and card["protected"] == "content"

    # the owner's own accept applies it, with the approval on record
    client.post(f"/api/proposals/{p.id}/decisions", headers=LOOPBACK, json={"hunk_id": h.id, "decision": "accept"})
    r = client.post(f"/api/proposals/{p.id}/apply", headers=LOOPBACK)
    assert r.status_code == 200, r.text and "is strng." in read(kb, "alpha")


def test_a_suggested_accept_made_before_the_lock_does_not_apply(client, kb):  # noqa: F811
    p = _typo(client, kb)                               # pre-marked while alpha was free
    assert p.decisions[p.hunks[0].id].suggested is True
    ops_protect.set_level("alpha", "content", root=kb)
    r = client.post(f"/api/proposals/{p.id}/apply", headers=LOOPBACK)
    assert r.status_code == 403 and "alpha" in r.text and "is strong." in read(kb, "alpha")


def test_an_unprotected_page_keeps_its_tier(client, kb):  # noqa: F811
    ops_protect.set_level("beta", "content", root=kb)
    p = _typo(client, kb)
    assert p.protected == {} and p.hunks[0].needs_owner is False
    assert p.decisions[p.hunks[0].id].suggested is True
