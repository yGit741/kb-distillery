"""The graph of a kb with the review profile: lines for main references, and the types it opens on."""
import json
import os
import shutil

import pytest

from kb_distillery.graph import cache, snapshot
from kb_distillery.vault import concepts

REVIEW = 'type: paper\nlayer: source'
PAGES = {
    "paper-a": (REVIEW, "[Bench](bench.md) and [Merge](merge.md)"),
    "paper-b": (REVIEW, "[Bench](bench.md) and [By hand](by-hand.md)"),
    "bench": ("type: idea\nlayer: concept", "[A](paper-a.md) [B](paper-b.md) [Merge](merge.md)"),
    "merge": ("type: idea\nlayer: concept", "[A](paper-a.md)"),
    "by-hand": ("type: question\nlayer: concept", "Text."),
}


@pytest.fixture
def root(tmp_path, monkeypatch):
    kb = tmp_path / "kb"
    shutil.copytree(snapshot.ROOT, kb, symlinks=True)
    shutil.rmtree(kb / "wiki")
    (kb / "wiki").mkdir()
    for slug, (fm, body) in PAGES.items():
        (kb / "wiki" / f"{slug}.md").write_text(f"---\n{fm}\n---\n\n# {slug}\n\n{body}\n")
    led = concepts.Ledger({"bench": {"type": "idea", "name": "Bench"}, "merge": {"type": "idea", "name": "Merge"}},
                          {("bench", "paper-a"): {"role": "main"}, ("bench", "paper-b"): {"role": "passing"},
                           ("merge", "paper-a"): {"role": "passing"}})
    (kb / concepts.LEDGER_REL).parent.mkdir(exist_ok=True)
    (kb / concepts.LEDGER_REL).write_text(led.dump())
    monkeypatch.setattr(snapshot, "ROOT", str(kb))
    cache.clear()
    yield kb
    cache.clear()


def _review(root):
    with open(root / "kb.toml", "a", encoding="utf-8") as f:
        f.write('\n[digest]\nprofile = "review"\n')


def _pairs(snap):
    """The pairs the graph draws a line between."""
    return {frozenset((x["source"], x["target"])) for x in snap["links"] if x["kind"] != "mention"}


ALL = {frozenset(p) for p in (("paper-a", "bench"), ("paper-b", "bench"), ("paper-a", "merge"), ("bench", "merge"), ("paper-b", "by-hand"))}
MAIN = ALL - {frozenset(("paper-b", "bench")), frozenset(("paper-a", "merge"))}


def test_only_main_references_get_a_line(root):
    _review(root)
    snap = snapshot.build_graph_snapshot()
    assert _pairs(snap) == MAIN                                  # a link added by hand, and one between concepts, stay
    degree = {n["id"]: (n["inDegree"], n["outDegree"]) for n in snap["nodes"]}
    assert degree["merge"] == (2, 1)                             # a passing mention still counts as a link
    assert {frozenset((x["source"], x["target"])) for x in snap["links"]} == ALL


def test_it_opens_on_reviews_ideas_and_questions(root):
    _review(root)
    start = snapshot.build_graph_snapshot()["schema"]["start_types"]
    assert {"paper", "idea", "question"} <= set(start) and "topic" not in start


def test_a_kb_without_the_profile_draws_every_link_and_names_no_opening_types(root):
    snap = snapshot.build_graph_snapshot()
    assert _pairs(snap) == ALL and "start_types" not in snap["schema"]
    assert {x["kind"] for x in snap["links"]} == {"wikilink"}


def test_a_changed_ledger_redraws_the_lines(root):
    _review(root)
    first = cache.cached_graph_snapshot()
    path = root / concepts.LEDGER_REL
    path.write_text(path.read_text().replace('"passing"', '"main"'))
    os.utime(path, ns=(1, 1))
    second = cache.cached_graph_snapshot()
    assert _pairs(second) == ALL and first["etag"] != second["etag"]


def test_a_broken_ledger_draws_every_link(root):
    _review(root)
    (root / concepts.LEDGER_REL).write_text(json.dumps([1]) + "\n")
    assert _pairs(snapshot.build_graph_snapshot()) == ALL
