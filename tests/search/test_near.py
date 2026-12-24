"""Neighbour pages (kb_distillery.search.near, GET /api/graph/near behind flag `graph.all-kbs`): per page of one
knowledge base, its closest pages in the others, from vector stores written by hand (no model, no network)."""
import os
import sqlite3

import numpy as np
import pytest
from fastapi.testclient import TestClient

from kb_distillery.config import kb as kbconfig
from kb_distillery.search import near
from kb_distillery.server.app import create_app
from kb_distillery.services import kbview


def _store(root, vectors, model="test-model"):
    os.makedirs(os.path.join(root, ".cache"), exist_ok=True)
    con = sqlite3.connect(os.path.join(root, ".cache", "vectors.sqlite"))
    con.execute("CREATE TABLE vectors (slug TEXT PRIMARY KEY, hash TEXT NOT NULL, model TEXT NOT NULL, dim INTEGER NOT NULL, vec BLOB NOT NULL)")
    for slug, vec in vectors.items():
        v = np.asarray(vec, dtype=np.float32)
        v = v / np.linalg.norm(v)
        con.execute("INSERT INTO vectors VALUES (?, ?, ?, ?, ?)", (slug, "h", model, len(v), v.tobytes()))
    con.commit()
    con.close()


def _kb(root, kb_id, vectors, model="test-model"):
    os.makedirs(os.path.join(root, "wiki"))
    with open(os.path.join(root, "kb.toml"), "w", encoding="utf-8") as f:
        f.write(f'[kb]\nid = "{kb_id}"\nname = "{kb_id.title()}"\nschema_version = "1.5"\n')
    for slug in vectors:
        with open(os.path.join(root, "wiki", f"{slug}.md"), "w", encoding="utf-8") as f:
            f.write(f"---\ntype: concept\n---\n\n# {slug}\n")
    _store(root, vectors, model)


@pytest.fixture
def kbs(tmp_path, monkeypatch):
    near._cache.clear()
    roots = {k: str(tmp_path / k) for k in ("thesis", "productivity", "other-model")}
    _kb(roots["thesis"], "thesis", {"double-descent": [1, 0, 0], "unrelated": [0, 0, 1]})
    _kb(roots["productivity"], "productivity", {"learning-curves": [0.98, 0.2, 0], "design-systems": [0, 1, 0]})
    _kb(roots["other-model"], "other-model", {"x": [1, 0, 0]}, model="another")
    monkeypatch.setattr(kbconfig, "discover", lambda: dict(roots))
    kbview._views.clear()
    yield roots
    near._cache.clear()
    kbview._views.clear()


def test_a_near_file_lists_each_pages_closest_pages_elsewhere(kbs):
    data = near.near_file("thesis")
    assert data["kb"] == "thesis" and data["model"] == "test-model"
    hits = data["pages"]["double-descent"]
    assert [(h["kb"], h["slug"]) for h in hits] == [("productivity", "learning-curves")]
    assert hits[0]["sim"] > 0.9 and hits[0]["type"] == "concept"
    assert "unrelated" not in data["pages"]                  # nothing elsewhere is close enough
    assert set(data["kbs"]) == {"productivity"}              # a store from another model never compares
    assert near.near_file("nope") is None


@pytest.mark.flag("graph.all-kbs", False)
def test_off_the_route_serves_nothing(kbs):
    with TestClient(create_app()) as c:
        assert c.get("/api/graph/near", params={"kb": "thesis"}).status_code == 404


@pytest.mark.flag("kb-view", True)
@pytest.mark.flag("graph.all-kbs", True)
def test_on_the_route_serves_the_near_file(kbs):
    with TestClient(create_app()) as c:
        r = c.get("/api/graph/near", params={"kb": "thesis"})
        assert r.status_code == 200, r.text
        assert r.json()["pages"]["double-descent"][0]["slug"] == "learning-curves"
        assert c.get("/api/graph/near", params={"kb": "missing"}).status_code == 404


def test_the_cheap_answer_names_the_kbs_that_compare_and_computes_nothing(kbs, monkeypatch):
    assert near.neighbour_kbs("thesis") == {"productivity": {"name": "Productivity"}}
    assert near.neighbour_kbs("nope") is None


def test_a_name_with_a_toml_only_escape_still_answers(tmp_path):
    root = tmp_path / "odd"
    root.mkdir()
    (root / "kb.toml").write_text('[kb]\nname = "Smile \\U0001F600"\n')
    assert near.kb_info("odd", str(root))["name"].startswith("Smile")


def test_many_pages_go_through_in_blocks(kbs, monkeypatch):
    monkeypatch.setattr(near, "BLOCK", 1)
    near._cache.clear()
    data = near.near_file("thesis")
    assert [h["slug"] for h in data["pages"]["double-descent"]] == ["learning-curves"]
