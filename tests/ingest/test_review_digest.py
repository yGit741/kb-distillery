"""Review digests one after the other (map, draft, finalize) on a small kb: waiting names, the page a second review
earns, links back on the first review, digesting again, and a finalize that fails."""
import json
from types import SimpleNamespace

import pytest

from kb_distillery.config import kb as kbconfig
from kb_distillery.ingest import concept_pages, draft, review, session
from kb_distillery.ingest import map as map_mod
from kb_distillery.vault import concepts, label_ideas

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

    def digest(n, mentions, new=(), finalize=True, ideas=()):
        sha = f"s{n}-{len(sessions)}"
        d = tmp_path / "s" / sha
        (d / "staging").mkdir(parents=True)
        (d / "backup").mkdir()
        raw = f"raw/printed-docs/2026-n{n}.pdf"
        sessions[sha] = {"raw": raw, "status": "open", "scope": {}, "backup_files": [], "new_files": [], "modified_files": []}
        claims = {"raw": raw, "title": f"Paper {n}", "review": n, "url": f"https://arxiv.org/abs/2601.0000{n}",
                  "take": {"verdict": "Good."}, "summary": f"Summary {n}.", "method": "M.", "areas": ["agents"],
                  "mentions": mentions, "new_concepts": list(new), "label_ideas": list(ideas)}
        claims, _ = review._checked(claims, [Q + " and Bench and GQA"], "", "none.pdf", str(tmp_path))
        (d / "claims.json").write_text(json.dumps(claims))
        map_mod.run_map(sha)
        draft.run_draft(sha)
        return session.finalize(sha) if finalize else sha
    return SimpleNamespace(root=tmp_path, digest=digest, lint=lint, sessions=sessions,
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


def test_a_question_page_says_its_question_once(kb):
    q = {"slug": "why", "name": "Why does it work?", "type": "question", "definition": "Nobody knows yet."}
    kb.digest(1, [_m("why", about=True)], [q])
    kb.digest(2, [_m("q-why-does-it-work")])
    page = kb.page("q-why-does-it-work")
    assert "maturity: open" in page and page.count("Why does it work?") == 1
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
    assert kb.sessions[old]["status"] == "open"                                         # so drafting again is enough
    draft.run_draft(old)
    assert session.finalize(old) == 0 and len(concepts.load(str(kb.root)).of("bench")) == 3


def test_a_map_after_the_draft_cannot_lose_the_ledger(kb):
    kb.digest(1, [_m("bench")], [BENCH])
    sha = kb.digest(2, [_m("bench")], finalize=False)
    map_mod.run_map(sha)
    assert session.finalize(sha) == 1 and "bench" not in kb.pages()
    draft.run_draft(sha)
    assert session.finalize(sha) == 0 and "Ada #2" in kb.page("bench")


def test_drafting_again_does_not_undo_another_digest(kb):
    old = kb.digest(1, [_m("bench")], [BENCH], finalize=False)
    draft.run_draft(old)
    topic = kb.root / "wiki" / "theme-agents.md"
    (kb.root / "s" / old / "staging" / "theme-agents.md").write_text(topic.read_text())
    topic.write_text(topic.read_text() + "\nadded since\n")
    draft.run_draft(old)
    assert session.finalize(old) == 0 and "added since" in kb.page("theme-agents")


GQA = {"slug": "gqa", "name": "GQA", "type": "resource", "definition": "D.", "variant_of": "bench"}


def _write(kb, slug, body, rels=""):
    (kb.root / "wiki" / f"{slug}.md").write_text(f"---\ntype: resource\nlayer: concept\n{rels}---\n\n# {slug.title()}\n\n{body}\n")


def test_a_page_the_ledger_does_not_know_keeps_what_was_written_by_hand(kb):
    _write(kb, "other", "O.")
    _write(kb, "bench", "Mine.\n\n## Variants\n\n- [Other](other.md)\n- a small one, no page",
           "relations:\n  - to: other\n    kind: variant-of\n    note: \"by hand\"\n")
    kb.digest(1, [_m("bench")])
    page = kb.page("bench")
    assert "- [Other](other.md)" in page and "a small one, no page" in page and "by hand" in page and "Ada #1" in page


def test_a_relation_added_by_hand_to_a_review_survives_another_digest(kb):
    _write(kb, "other", "O.")
    kb.digest(1, [_m("bench")], [BENCH])
    first = next(s for s in kb.pages() if s.startswith("paper-"))
    path = kb.root / "wiki" / f"{first}.md"
    path.write_text(path.read_text().replace("\n---\n", "\nrelations:\n  - to: other\n    kind: uses\n---\n", 1))
    kb.digest(2, [_m("bench")])
    assert "to: other" in kb.page(first) and "to: bench" in kb.page(first)


def test_a_variant_of_a_page_the_ledger_does_not_know(kb):
    _write(kb, "bench", "Mine.")
    kb.digest(1, [_m("gqa")], [GQA])
    kb.digest(2, [_m("gqa")])
    assert "- **Has the variant** [GQA](gqa.md)" in kb.page("bench") and "**A variant of** [Bench](bench.md)" in kb.page("gqa")


def test_a_variant_gets_its_link_when_the_base_earns_its_page_later(kb):
    kb.digest(1, [_m("bench"), _m("gqa")], [BENCH, GQA])
    kb.digest(2, [_m("gqa")])
    assert "bench" not in kb.pages() and "variant" not in kb.page("gqa")
    kb.digest(3, [_m("bench")])
    assert "**A variant of** [Bench](bench.md)" in kb.page("gqa") and "kind: variant-of" in kb.page("gqa")


def test_a_renamed_review_keeps_its_mentions(kb):
    kb.digest(1, [_m("bench")], [BENCH])
    first = next(s for s in kb.pages() if s.startswith("paper-"))
    (kb.root / "wiki" / f"{first}.md").rename(kb.root / "wiki" / "paper-renamed.md")
    (kb.root / "meta" / "aliases.tsv").write_text(f"{first}\tpaper-renamed\n")
    kb.digest(2, [_m("bench")])
    assert "(paper-renamed.md)" in kb.page("bench") and "[Bench](bench.md)" in kb.page("paper-renamed")


def test_a_review_that_is_gone_does_not_count(kb):
    kb.digest(1, [_m("bench")], [BENCH])
    next((kb.root / "wiki").glob("paper-*.md")).unlink()
    kb.digest(2, [_m("bench")])
    assert "bench" not in kb.pages()


def test_a_name_gone_from_the_ledger_after_extract_is_put_back(kb):
    kb.digest(1, [_m("bench")], [BENCH])
    sha = kb.digest(2, [_m("bench")], finalize=False)
    (kb.root / concepts.LEDGER_REL).write_text("")
    draft.run_draft(sha)
    assert session.finalize(sha) == 0 and concepts.load(str(kb.root)).concepts["bench"]["name"] == "Bench"


def test_one_name_for_two_new_concepts_keeps_both(kb):
    text = [Q + " and CLIP"]
    new = [{"slug": "clip", "name": "CLIP", "type": t, "definition": f"The {t}."} for t in ("idea", "resource")]
    claims, dropped = review.check({"mentions": [_m("clip"), _m("clip-resource")], "new_concepts": new}, text, ["idea", "resource"])
    assert {s: c["type"] for s, c in claims["new_concepts"].items()} == {"clip": "idea", "clip-resource": "resource"}
    assert any("share this name" in d for d in dropped)


def test_malformed_fields_are_put_in_shape():
    claims, _ = review.check({"title": "T", "url": ["x"], "citekey": "a\nmaturity: x", "review": "#395", "year": "2025",
                              "take": {"verdict": ["no"], "liked": "good"}, "results_table": 5, "method": "One.\n## Two\nThree.",
                              "mentions": 3, "new_concepts": "x", "links": {}, "summary": "S."}, ["text"], ["idea"])
    assert (claims["review"], claims["year"], claims["url"], claims["results_table"]) == (395, 2025, "", [])
    assert claims["take"] == {"verdict": "", "liked": ["good"], "doubts": [], "own_work": []}
    assert "\n" not in claims["citekey"] and "#" not in claims["method"]
    claims, _ = review.check({"take": "Nice."}, ["text"], ["idea"])
    assert claims["take"]["verdict"] == "Nice."


def test_a_shorter_address_than_the_printed_one_is_not_printed():
    pages = ["Code: https://github.com/org/repo. More at https://a.org/x/ too."]
    assert review.printed_url("https://github.com/org/repo", pages) and review.printed_url("https://a.org/x", pages)
    assert not review.printed_url("https://github.com/org", pages)


def test_a_rename_keeps_the_base():
    led = concepts.Ledger({"a": {"type": "idea", "name": "A", "variant_of": "b"}, "b": {"type": "idea", "name": "B"}})
    led.merge("a", "a2")
    assert led.concepts["a2"]["variant_of"] == "b"


def test_a_variant_is_linked_both_ways(kb):
    kb.digest(1, [_m("bench")], [BENCH])
    kb.digest(2, [_m("bench"), _m("gqa")], [{"slug": "gqa", "name": "GQA", "type": "resource", "definition": "D.", "variant_of": "bench"}])
    kb.digest(3, [_m("gqa")])
    assert "**A variant of** [Bench](bench.md)" in kb.page("gqa") and "kind: variant-of" in kb.page("gqa")
    assert "## Related concepts\n\n- **Has the variant** [GQA](gqa.md)" in kb.page("bench")


def test_a_concept_merged_by_hand_leaves_no_false_variant_or_relation(kb):
    kb.digest(1, [_m("bench"), _m("gqa")], [BENCH, GQA])
    kb.digest(2, [_m("bench"), _m("gqa")])
    first = next(p for p in (kb.root / "wiki").glob("paper-*.md") if "Paper 1" in p.read_text())
    _write(kb, "zed", "Z.")
    (kb.root / "wiki" / "gqa.md").unlink()
    (kb.root / "meta" / "aliases.tsv").write_text("gqa\tzed\n")
    for p in (kb.root / "wiki").glob("*.md"):
        p.write_text(p.read_text().replace("(gqa.md)", "(zed.md)").replace("to: gqa", "to: zed"))
    assert "(zed.md)" in kb.page("bench")
    kb.digest(1, [_m("bench")])
    assert "to: zed" not in first.read_text() and "to: bench" in first.read_text()


def test_variants_written_by_hand_keep_their_layout():
    led = concepts.Ledger({"a": {"type": "idea", "name": "A"}, "b": {"type": "idea", "name": "B", "variant_of": "a"}})
    page = "---\ntype: idea\n---\n\n# A\n\nD.\n\n## Variants\n\nOne.\n\n```\nx\n\ny\n```\n"
    once = concept_pages.concept_page("a", led, {"a": "A", "b": "B"}, existing=page)
    assert "## Related concepts\n\n- **Has the variant** [B](b.md)\n\n## Variants\n\nOne.\n\n```\nx\n\ny\n```" in once
    assert concept_pages.concept_page("a", led, {"a": "A", "b": "B"}, existing=once, before=led) == once


def test_a_page_renamed_twice_is_found(tmp_path):
    (tmp_path / "meta").mkdir()
    (tmp_path / "meta" / "aliases.tsv").write_text("a\tb\nb\tc\nx\ty\ny\tx\n")
    names = concepts.aliases(str(tmp_path))
    assert names["a"] == names["b"] == "c" and set(names) == {"a", "b", "x", "y"}


def test_a_draft_that_crashes_leaves_nothing_to_finalize(kb, monkeypatch):
    sha = kb.digest(1, [_m("bench")], [BENCH], finalize=False)
    monkeypatch.setattr(concept_pages, "refresh_review", lambda *_a, **_k: 1 / 0)
    with pytest.raises(ZeroDivisionError):
        draft.run_draft(sha)
    assert session.finalize(sha) == 1 and not (kb.root / concepts.LEDGER_REL).exists()


def test_the_method_keeps_its_paragraphs_and_code():
    claims, _ = review.check({"method": "First.\n\n## Head\n\n```\n# a comment\n```\nLast."}, ["text"], ["idea"])
    assert claims["method"] == "First.\n\nHead\n\n```\n# a comment\n```\nLast."


def test_a_variant_line_goes_when_its_concept_is_merged_into_one_the_ledger_knows(kb):
    zed = {**BENCH, "slug": "zed", "name": "Zed"}
    gqa = {"slug": "gqa", "name": "GQA", "type": "idea", "definition": "Grouped query attention shares keys.", "variant_of": "bench"}
    kb.digest(1, [_m("bench"), _m("gqa", about=True), _m("zed", "main")], [BENCH, gqa, zed])
    kb.digest(2, [_m("bench"), _m("gqa"), _m("zed")])
    assert "- **Has the variant** [GQA](gqa.md)" in kb.page("bench")
    (kb.root / "wiki" / "gqa.md").unlink()
    (kb.root / "meta" / "aliases.tsv").write_text("gqa\tzed\n")
    path = kb.root / "wiki" / "bench.md"
    path.write_text(path.read_text().replace("(gqa.md)", "(zed.md)"))
    kb.digest(3, [_m("zed")])                                       # does not name bench at all
    assert "## Related concepts" not in kb.page("bench")


def test_a_first_draft_that_crashes_cannot_be_finalized(kb, monkeypatch):
    with monkeypatch.context() as m:
        m.setattr(concept_pages, "updated", lambda *_a, **_k: 1 / 0)
        with pytest.raises(ZeroDivisionError):
            kb.digest(1, [_m("bench")], [BENCH])
    assert session.finalize(next(iter(kb.sessions))) == 1 and kb.pages() == {"theme-agents"}


def test_a_long_question_does_not_gain_its_own_clipped_title(kb):
    q = "How can a very long question that goes on and on and on be kept whole when its page title has to be clipped short?"
    new = {"slug": "x", "name": q, "type": "question", "definition": "An open question.", "area": "agents"}
    kb.digest(1, [_m("x", about=True)], [new])
    kb.digest(2, [_m("x", about=True)], [new])
    slug = next(s for s in kb.pages() if s.startswith("q-"))
    kb.digest(3, [_m(slug)])
    assert "Also called" not in kb.page(slug) and "also" not in concepts.load(str(kb.root)).concepts[slug]


def test_a_formula_names_its_paper_and_a_figure_takes_its_place():
    idea = {"type": "idea", "name": "X", "opening": "X is a thing.", "formula": {"latex": "a=b", "symbols": {"a": "one"}, "review": "paper-1"}}
    titles = {"paper-1": "Ada #1"}
    text = concept_pages.own_text(idea, titles)
    assert "$$\na=b\n$$" in text and "From [Ada #1](paper-1.md)." in text
    text = concept_pages.own_text({**idea, "figure": {"ref": "figure:a/p0001/1", "review": "paper-1", "page": 1}}, titles)
    assert "![Figure](figure:a/p0001/1)" in text and "$$" not in text


def test_a_rename_keeps_the_written_text_and_a_merge_keeps_the_targets():
    led = concepts.Ledger({"a": {"name": "A", "opening": "Old.", "written": {"text": "1"}}, "b": {"name": "B", "opening": "Mine."}})
    led.merge("a", "c")
    assert led.concepts["c"]["opening"] == "Old." and led.concepts["c"]["written"] == {"text": "1"}
    led.merge("c", "b")
    assert led.concepts["b"]["opening"] == "Mine." and "written" not in led.concepts["b"]


def test_label_ideas_are_set_aside_and_replaced_with_their_review(kb):
    def idea(label, group="modality", why="It fits."):
        return {"label": label, "group": group, "why": why}
    path = kb.root / label_ideas.REL
    assert kb.digest(1, [_m("bench")], [BENCH]) == 0 and not path.exists()
    kb.digest(1, [_m("bench")], [BENCH], ideas=[idea("speech"), idea("2024", "year"), idea("agents", "field"), idea("text", why="")])
    assert [(r["review"], r["group"], r["label"]) for r in label_ideas.load(str(kb.root))] == [("paper-2026-n1", "modality", "speech")]
    kb.digest(2, [_m("bench")], ideas=[idea("Speech", "Modality"), idea("survey", "kind of contribution")])
    assert label_ideas.counts(label_ideas.load(str(kb.root)))["modality"] == {"speech": ["paper-2026-n1", "paper-2026-n2"]}
    assert "   2  speech" in label_ideas.table(label_ideas.load(str(kb.root)))
    assert "- modality: speech" in review.context_block(ideas=label_ideas.load(str(kb.root)))
    assert "speech" not in kb.page("paper-2026-n1")
    before = path.read_text()
    kb.lint.returncode = 1
    assert kb.digest(2, [_m("bench")]) == 1 and path.read_text() == before           # put back when the digest fails
    kb.lint.returncode = 0
    kb.digest(2, [_m("bench")])
    assert [r["review"] for r in label_ideas.load(str(kb.root))] == ["paper-2026-n1"]
