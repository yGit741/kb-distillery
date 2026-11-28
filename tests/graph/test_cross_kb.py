"""`near-kb` relations between knowledge bases on one canvas (flag `graph.all-kbs`): computed from each one's card
vectors, for the view only. The vector stores here are written by hand: no model, no network."""
import os
import sqlite3
from types import SimpleNamespace

import numpy as np
import pytest
from fastapi.testclient import TestClient

from kb_distillery.config import kb as kbconfig
from kb_distillery.graph import cross_kb, relations
from kb_distillery.server.app import create_app
from kb_distillery.services import kbview


def _store(root, vectors, model="test-model"):
    os.makedirs(os.path.join(root, ".cache"), exist_ok=True)
    con = sqlite3.connect(os.path.join(root, ".cache", "vectors.sqlite"))
    con.execute("CREATE TABLE vectors (slug TEXT PRIMARY KEY, hash TEXT NOT NULL, model TEXT NOT NULL, dim INTEGER NOT NULL, vec BLOB NOT NULL)")
    for slug, vec in vectors.items():
        v = np.asarray(vec, dtype=np.float32)
        con.execute("INSERT INTO vectors VALUES (?, ?, ?, ?, ?)", (slug, "h", model, len(v), v.tobytes()))
    con.commit()
    con.close()


def _kb(root, kb_id, pages):
    os.makedirs(os.path.join(root, "wiki"))
    with open(os.path.join(root, "kb.toml"), "w", encoding="utf-8") as f:
        f.write(f'[kb]\nid = "{kb_id}"\nname = "{kb_id.title()}"\nschema_version = "1.5"\n[types.concept.idea]\nlabel = "Ideas"\n')
    for slug in pages:
        with open(os.path.join(root, "wiki", f"{slug}.md"), "w", encoding="utf-8") as f:
            f.write(f"---\ntype: idea\n---\n\n# {slug.title()}\n\nText.\n")


@pytest.fixture(autouse=True)
def _fresh_caches():
    relations._VEC_CACHE.clear()
    cross_kb._NEAR_CACHE.clear()
    yield
    relations._VEC_CACHE.clear()
    cross_kb._NEAR_CACHE.clear()


def _views(tmp_path, a_vecs, b_vecs, b_model="test-model"):
    a, b = str(tmp_path / "kb-thesis"), str(tmp_path / "kb-productivity")
    os.makedirs(a)
    os.makedirs(b)
    if a_vecs is not None:
        _store(a, a_vecs)
    if b_vecs is not None:
        _store(b, b_vecs, b_model)
    return [SimpleNamespace(id="thesis", name="Thesis", root=a), SimpleNamespace(id="productivity", name="Productivity", root=b)]


A = {"double-descent": [1, 0, 0], "phase-transition": [0, 1, 0], "unrelated": [0, 0, 1]}
B = {"learning-curves": [0.98, 0.2, 0], "design-systems": [0, 0.1, -1], "not-drawn": [1, 0, 0]}


def test_the_closest_pages_across_two_knowledge_bases_are_joined(tmp_path):
    views = _views(tmp_path, A, B)
    drawn = {"thesis": set(A), "productivity": {"learning-curves", "design-systems"}}
    edges, skipped = cross_kb.near_edges(views, drawn)
    assert skipped == []
    assert [(e["source"], e["target"], e["kind"], e["origin"]) for e in edges] == [
        ("thesis:double-descent", "productivity:learning-curves", "near-kb", "computed")]
    assert edges[0]["weight"] == pytest.approx(0.98, abs=0.01) and "Thesis and Productivity" in edges[0]["note"]
    # a page that is not on the canvas is never joined, however close; never a link inside one knowledge base
    assert not any("not-drawn" in e["target"] for e in edges)
    assert all(e["source"].split(":")[0] != e["target"].split(":")[0] for e in edges)


def test_stores_that_do_not_compare_are_skipped_and_said(tmp_path):
    views = _views(tmp_path, A, B, b_model="another-model")
    edges, skipped = cross_kb.near_edges(views, {"thesis": set(A), "productivity": set(B)})
    assert edges == [] and skipped == [{"kbs": ["thesis", "productivity"], "reason": "their vectors come from different models"}]
    relations._VEC_CACHE.clear()
    views = _views(tmp_path / "second", A, None)
    edges, skipped = cross_kb.near_edges(views, {"thesis": set(A), "productivity": set(B)})
    assert edges == [] and skipped[0]["kbs"] == ["productivity"] and "no usable vectors" in skipped[0]["reason"]


def test_one_knowledge_base_is_left_as_it_is(tmp_path):
    snap = {"etag": "e", "nodes": [{"id": "a"}], "relations": None}
    assert cross_kb.add_to(snap, _views(tmp_path, A, B)[:1]) is snap


@pytest.fixture
def two_kbs(tmp_path, monkeypatch):
    a, b = str(tmp_path / "kb-thesis"), str(tmp_path / "kb-productivity")
    _kb(a, "thesis", A)
    _kb(b, "productivity", ["learning-curves", "design-systems"])
    _store(a, A)
    _store(b, B)
    monkeypatch.setattr(kbconfig, "discover", lambda: {"thesis": a, "productivity": b})
    kbview._views.clear()
    with TestClient(create_app()) as c:
        yield c
    kbview._views.clear()


def test_small_stores_bad_vectors_and_the_cap(tmp_path, monkeypatch):
    # k larger than the other knowledge base, a NaN vector, and the per-pair cap keeping the strongest
    a = {"x": [1, 0], "y": [0.9, 0.1], "broken": [float("nan"), 1]}
    b = {"only": [1, 0]}
    views = _views(tmp_path, a, b)
    edges, skipped = cross_kb.near_edges(views, {"thesis": set(a), "productivity": set(b)}, k=5)
    assert skipped == [] and [(e["source"], e["target"]) for e in edges] == [("thesis:x", "productivity:only"), ("thesis:y", "productivity:only")]
    capped, _ = cross_kb.near_edges(views, {"thesis": set(a), "productivity": set(b)}, k=5, limit=1)
    assert [(e["source"], e["target"]) for e in capped] == [("thesis:x", "productivity:only")]
    # the same canvas again is answered from the cache: no second matrix product
    monkeypatch.setattr(cross_kb, "_near_edges", lambda *a, **k: pytest.fail("recomputed"))
    again, _ = cross_kb.near_edges(views, {"thesis": set(a), "productivity": set(b)}, k=5, limit=1)
    assert again == capped


@pytest.mark.flag("kb-view", True)
@pytest.mark.flag("graph-relations", False)
@pytest.mark.flag("graph.all-kbs", True)
def test_without_typed_relations_nothing_is_added(two_kbs):
    j = two_kbs.get("/api/graph?kb=thesis,productivity").json()
    assert j.get("relations") is None and j.get("cross_kb") is None       # "relations present" still means graph-relations


@pytest.mark.flag("kb-view", True)
@pytest.mark.flag("graph-relations", True)
@pytest.mark.flag("graph.all-kbs", True)
def test_the_graph_of_two_knowledge_bases_carries_the_near_relations(two_kbs):
    j = two_kbs.get("/api/graph?kb=thesis,productivity").json()
    near = [r for r in j["relations"] if r["kind"] == "near-kb"]
    assert [(r["source"], r["target"]) for r in near] == [("thesis:double-descent", "productivity:learning-curves")]
    assert j["cross_kb"]["relations"] == 1 and j["cross_kb"]["skipped"] == []
    one = two_kbs.get("/api/graph?kb=thesis").json()                 # a single knowledge base: nothing to compare
    assert one.get("cross_kb") is None and not any(r["kind"] == "near-kb" for r in one.get("relations") or [])
    # nothing was written into either knowledge base: the relations exist in the answer only
    for kb_id, pages in (("thesis", A), ("productivity", ["learning-curves", "design-systems"])):
        wiki = os.path.join(kbconfig.discover()[kb_id], "wiki")
        assert sorted(os.listdir(wiki)) == sorted(f"{p}.md" for p in pages)
        assert all("near-kb" not in open(os.path.join(wiki, f), encoding="utf-8").read() for f in os.listdir(wiki))


@pytest.mark.flag("kb-view", True)
@pytest.mark.flag("graph-relations", True)
@pytest.mark.flag("graph.all-kbs", True)
def test_a_failed_comparison_still_sends_the_graph(two_kbs, monkeypatch):
    def broken(*_a, **_k):
        raise FileNotFoundError("vectors.sqlite went away")

    monkeypatch.setattr(cross_kb, "add_to", broken)
    r = two_kbs.get("/api/graph?kb=thesis,productivity")
    assert r.status_code == 200                                       # nearness is an overlay: the canvas keeps its graph
    assert r.json().get("cross_kb") is None and r.json()["node_count"] > 0


@pytest.mark.flag("kb-view", True)
@pytest.mark.flag("graph-relations", True)
@pytest.mark.flag("graph.all-kbs", False)
def test_flag_off_the_merged_graph_is_as_before(two_kbs, monkeypatch):
    monkeypatch.setattr(cross_kb, "add_to", lambda *a, **k: pytest.fail("nearness must not be computed while the flag is off"))
    j = two_kbs.get("/api/graph?kb=thesis,productivity").json()
    assert j.get("cross_kb") is None and isinstance(j["relations"], list)
    assert not any(r["kind"] == "near-kb" for r in j.get("relations") or [])
