"""Review digests one after the other (map, draft, finalize) on a small kb: waiting names, the page a second review
earns, links back on the first review, digesting again, and a finalize that fails."""
import json
from types import SimpleNamespace

import pytest

from kb_distillery.config import kb as kbconfig
from kb_distillery.ingest import concept_pages, draft, review, session
from kb_distillery.ingest import map as map_mod
from kb_distillery.vault import concepts

KB = """[kb]
id = "t"
name = "T"
schema_version = "1.5"
[types]
areas = ["agents"]
[types.concept.topic]
label = "Topic"
prefix = "theme-"
[types.concept.idea]
label = "Idea"
prefix = ""
[types.concept.question]
label = "Question"
prefix = "q-"
status = ["open", "partial", "resolved"]
[types.concept.resource]
label = "Resource"
prefix = ""
[edges]
types = ["introduces", "uses", "addresses", "variant-of"]
[digest]
profile = "review"
[digest.review]
reviewer = "Ada"
"""
Q = "copied exactly from the paper"


@pytest.fixture
def kb(tmp_path, monkeypatch):
    (tmp_path / "kb.toml").write_text(KB)
    (tmp_path / "wiki").mkdir()
    (tmp_path / "meta").mkdir()
    (tmp_path / "wiki" / "theme-agents.md").write_text("---\ntype: topic\n---\n\n# Agents\n\n## Key concepts\n\n## Papers\n")
    cfg = kbconfig.load(str(tmp_path))
    monkeypatch.setattr(kbconfig, "current", lambda: cfg)
    sessions = {}
    monkeypatch.setattr(concepts, "declared_types", lambda cfg=None: ["idea", "question", "resource"])
    for mod in (draft, session, map_mod):
        monkeypatch.setattr(mod, "ROOT", str(tmp_path))
        monkeypatch.setattr(mod, "session_dir", lambda sha: str(tmp_path / "s" / sha))
        monkeypatch.setattr(mod, "load_session", lambda sha: sessions[sha])
    for mod in (session, map_mod):
        monkeypatch.setattr(mod, "save_session", lambda sha, s: sessions.__setitem__(sha, s))
    titles = lambda: {p.stem: p.read_text().split("\n# ", 1)[1].split("\n")[0] for p in (tmp_path / "wiki").glob("*.md")}  # noqa: E731
    monkeypatch.setattr(draft, "wiki_titles", titles)
    monkeypatch.setattr(map_mod, "wiki_slugs", lambda: set(titles()))
    monkeypatch.setattr(map_mod, "existing_digest_for_raw",
                        lambda raw: next((f"wiki/{s}.md" for s in titles() if s == "paper-" + raw[-10:-4]), None))
    monkeypatch.setattr(map_mod, "parse_frontmatter", lambda _t: {"type": "paper"})
    monkeypatch.setattr(draft, "TOPIC_SLUGS", ["agents"])
    monkeypatch.setattr(map_mod, "TOPIC_SLUGS", ["agents"])
    monkeypatch.setattr(session, "page_title", lambda s: titles().get(s, s))
    monkeypatch.setattr(session, "_append_log", lambda *_a: None)
    monkeypatch.setitem(concept_pages.TYPE_LABEL, "resource", "Resource")       # read once per process, from its kb.toml
    monkeypatch.setitem(concept_pages.TYPE_STATUS, "resource", {"seed"})
    lint = SimpleNamespace(returncode=0, stdout="", stderr="")
    monkeypatch.setattr(session, "subprocess", SimpleNamespace(run=lambda *_a, **_k: lint))

    def digest(n, mentions, new=(), finalize=True):
        sha = f"s{n}-{len(sessions)}"
        d = tmp_path / "s" / sha
        (d / "staging").mkdir(parents=True)
        (d / "backup").mkdir()
        raw = f"raw/printed-docs/2026-n{n}.pdf"
        sessions[sha] = {"raw": raw, "status": "open", "scope": {}, "backup_files": [], "new_files": [], "modified_files": []}
        claims = {"raw": raw, "title": f"Paper {n}", "review": n, "url": f"https://arxiv.org/abs/2601.0000{n}",
                  "take": {"verdict": "Good."}, "summary": f"Summary {n}.", "method": "M.", "areas": ["agents"],
                  "mentions": mentions, "new_concepts": list(new)}
        claims, _ = review._checked(claims, [Q + " and Bench and GQA"], "", "none.pdf", str(tmp_path))
        (d / "claims.json").write_text(json.dumps(claims))
        map_mod.run_map(sha)
        draft.run_draft(sha)
        return session.finalize(sha) if finalize else sha
    return SimpleNamespace(root=tmp_path, digest=digest, lint=lint,
                           page=lambda s: (tmp_path / "wiki" / f"{s}.md").read_text(),
                           pages=lambda: {p.stem for p in (tmp_path / "wiki").glob("*.md")})


def _m(c, role="main", says="It scores 40.", **kw):
    return {"concept": c, "role": role, "kind": "uses", "says": says, "quote": Q if role == "main" else "", **kw}


BENCH = {"slug": "bench", "name": "Bench", "type": "resource", "definition": "A set of tasks.", "area": "agents", "scoring": "Points."}


def test_a_second_review_earns_the_page_and_the_first_one_links_to_it(kb):
    assert kb.digest(1, [_m("bench")], [BENCH]) == 0
    first = next(s for s in kb.pages() if s.startswith("paper-"))
    assert "bench" not in kb.pages() and "without a page yet: Bench." in kb.page(first)
    assert "relations:" not in kb.page(first)
    assert kb.digest(2, [_m("bench", "passing", "Named as a test.")]) == 0             # the second reuses the waiting name
    page = kb.page("bench")
    assert "type: resource" in page and "# Bench\n\nA set of tasks.\n\n## How it is scored\n\nPoints." in page
    main, also = page.split("## Also mentioned in")
    assert "Ada #1" in main and f"“{Q}” (p. 1)" in main and "Ada #2" in also and "“" not in also
    assert "[Bench](bench.md) (Resource) · **Uses**" in kb.page(first) and "without a page" not in kb.page(first)
    assert "to: bench" in kb.page(first)
    second = next(s for s in kb.pages() if s.startswith("paper-") and s != first)
    assert "**Mentioned** · Named as a test." in kb.page(second) and "relations:" not in kb.page(second)
    assert "[Bench](bench.md)" in kb.page("theme-agents")
    assert not any(h in page for h in ("One-liner", "Why I care", "Hypotheses", "Threads"))


def test_digesting_again_replaces_the_mention_and_keeps_hand_written_text(kb):
    kb.digest(1, [_m("bench")], [BENCH])
    kb.digest(2, [_m("bench")])
    path = kb.root / "wiki" / "bench.md"
    path.write_text(path.read_text().replace("A set of tasks.", "A set of tasks, by hand.") + "\n## My notes\n\nmine\n")
    kb.digest(2, [_m("bench", says="It scores 50.")])
    page = kb.page("bench")
    assert page.count("Ada #2") == 1 and "It scores 50." in page and "by hand" in page and page.rstrip().endswith("mine")
    assert len(concepts.load(str(kb.root)).of("bench")) == 2


def test_one_paper_reviewed_twice_is_not_two_papers(kb):
    led = concepts.Ledger({"bench": {"type": "resource", "name": "Bench", "definition": "d"}})
    led.add_mention("bench", "paper-old", {"role": "main", "kind": "uses", "says": "s", "source": "arxiv:2601.00001"})
    (kb.root / concepts.LEDGER_REL).write_text(led.dump())
    kb.digest(1, [_m("bench")])
    assert "bench" not in kb.pages()


def test_a_question_page_keeps_the_section_lint_asks_for(kb):
    q = {"slug": "why", "name": "Why does it work?", "type": "question", "definition": "Nobody knows yet."}
    kb.digest(1, [_m("why", about=True)], [q])
    kb.digest(2, [_m("q-why-does-it-work")])
    page = kb.page("q-why-does-it-work")
    assert "maturity: open" in page and "## Question\n\nWhy does it work?" in page
    assert "## Main references: how each review answers it" in page and "**Helps answer**" in page
    assert page.count("From the reviews digested so far") == 1


def test_a_failed_finalize_takes_the_ledger_back(kb):
    kb.digest(1, [_m("bench")], [BENCH])
    before = (kb.root / concepts.LEDGER_REL).read_text()
    kb.lint.returncode = 1
    assert kb.digest(2, [_m("bench")]) == 1
    assert (kb.root / concepts.LEDGER_REL).read_text() == before and "bench" not in kb.pages()


def test_a_draft_made_before_another_digest_must_be_made_again(kb):
    kb.digest(1, [_m("bench")], [BENCH])
    old = kb.digest(2, [_m("bench")], finalize=False)
    kb.digest(3, [_m("bench")])
    before = (kb.root / concepts.LEDGER_REL).read_text()
    assert session.finalize(old) == 1 and (kb.root / concepts.LEDGER_REL).read_text() == before


def test_a_variant_is_linked_both_ways(kb):
    kb.digest(1, [_m("bench")], [BENCH])
    kb.digest(2, [_m("bench"), _m("gqa")], [{"slug": "gqa", "name": "GQA", "type": "resource", "definition": "D.", "variant_of": "bench"}])
    kb.digest(3, [_m("gqa")])
    assert "A variant of [Bench](bench.md)" in kb.page("gqa") and "kind: variant-of" in kb.page("gqa")
    assert "## Variants\n\n- [GQA](gqa.md)" in kb.page("bench")
