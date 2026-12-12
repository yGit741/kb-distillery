"""Review profile of full-digest (kb_distillery.ingest.review): quotes checked against the paper, page shape."""
from types import SimpleNamespace

from kb_distillery.ingest import review

PAGES = [
    "We introduce Harness$^2$, a plug-and-play, *recursive agent harnessing* framework for open worlds.",
    "Each candidate harness is executed on the same task under matched model and environment configurations.\n"
    "Results on WorkBuddy-Bench show gains of up to 11.5 points over the base harness.",
]


def _cfg(digest=None, edges=None, types=None):
    data = {"digest": digest or {}, "edges": edges or {}, "types": types or {}}
    return SimpleNamespace(section=lambda name: data.get(name, {}))


def test_conf_only_for_the_review_profile():
    assert review.conf(_cfg()) is None
    c = review.conf(_cfg({"profile": "review", "review": {"reviewer": "Ada"}}))
    assert c == {"reviewer": "Ada", "title": review.DEFAULT_TITLE}


def test_allowed_kinds_follow_the_kb_edges():
    assert review.allowed_kinds(_cfg()) == list(review.KINDS)
    assert review.allowed_kinds(_cfg(edges={"types": ["uses", "extends"]})) == ["extends", "uses"]


def test_find_page_survives_markup_and_spans_pages():
    assert review.find_page("a plug-and-play, recursive agent harnessing framework", PAGES) == 1
    assert review.find_page("show gains of up to 11.5 points", PAGES) == 2
    assert review.find_page("for open worlds. Each candidate harness is executed", PAGES) == 1
    assert review.find_page("a sentence the paper never wrote at all", PAGES) is None
    assert review.find_page("Harness", PAGES) is None                         # too short to prove anything


def test_check_keeps_only_quoted_allowed_relations():
    claims = {
        "title": "Harness2", "areas": ["agents"], "results": [], "in_short": "Agents edit their harness.",
        "relations": [
            {"kind": "introduces", "to": "Recursive agent harnessing", "quote": "a plug-and-play, recursive agent harnessing framework"},
            {"kind": "evaluated-on", "to": "WorkBuddy-Bench", "quote": "Results on WorkBuddy-Bench show gains of up to 11.5 points"},
            {"kind": "example-of", "to": "test-time-adaptation", "quote": "it adapts at test time like many methods"},
            {"kind": "contradicts", "to": "x", "quote": "Each candidate harness is executed on the same task"},
            {"kind": "praises", "to": "y", "quote": "Each candidate harness is executed on the same task"},
            {"kind": "addresses", "to": "Can an agent improve without an answer key?",
             "quote": "executed on the same task under matched model and environment configurations"},
        ],
        "new_ideas": [{"slug": "recursive-agent-harnessing", "name": "Recursive agent harnessing", "definition": "An agent edits its own harness."},
                      {"slug": "never-linked", "name": "x", "definition": "y"}],
        "findings": [{"idea": "workbuddy-bench", "finding": "Gains up to 11.5", "quote": "show gains of up to 11.5 points"},
                     {"idea": "z", "finding": "made up", "quote": "nothing like this appears anywhere"}],
        "open_questions": ["a?", "b?", "c?"],
    }
    out, dropped = review.check(claims, PAGES, list(review.KINDS))
    kinds = {(r["kind"], r["to"]) for r in out["relations"]}
    assert ("introduces", "recursive-agent-harnessing") in kinds
    assert ("evaluated-on", "workbuddy-bench") in kinds
    assert any(r["kind"] == "addresses" and r["to"].startswith("q-can-an-agent") for r in out["relations"])
    assert len(out["relations"]) == 3 and len(dropped) == 4
    assert [i["slug"] for i in out["new_ideas"]] == ["recursive-agent-harnessing"]
    assert [f["idea"] for f in out["findings"]] == ["workbuddy-bench"]
    assert out["open_questions"][0].startswith("Can an agent") and len(out["open_questions"]) == 3
    assert out["concepts"] == ["agents", "recursive-agent-harnessing", "workbuddy-bench"]
    assert out["results"] == ["Agents edit their harness."]
    assert next(r for r in out["relations"] if r["kind"] == "evaluated-on")["page"] == 2


def test_introduces_is_capped():
    rels = [{"kind": "introduces", "to": f"idea-{i}", "quote": "a plug-and-play, recursive agent harnessing framework"}
            for i in range(4)]
    out, dropped = review.check({"relations": rels, "results": ["r"]}, PAGES, list(review.KINDS))
    assert len(out["relations"]) == review.MAX_INTRODUCES
    assert sum("over" in d for d in dropped) == 2


def test_render_paper_has_take_divider_sections_and_no_notes():
    rconf = {"reviewer": "Ada", "title": review.DEFAULT_TITLE}
    claims = {"raw": "raw/printed-docs/2026-x.pdf", "title": "Harness2", "review": 621, "review_date": "2026-11-27",
              "url": "https://arxiv.org/abs/2610.14224", "authors": ["Octo Cat"], "year": 2026,
              "take": {"verdict": "Practical.", "liked": ["Open code"], "doubts": [], "own_work": []},
              "in_short": "Agents edit their harness.", "problem": "P.", "method": "M.", "results": ["Agents edit their harness."],
              "results_table": [{"benchmark": "WB", "setup": "k=1", "base": "64.2", "result": "75.7"}],
              "drivers": [], "limitations": ["Cost."], "recommendations": ["Code: github.com/octocat/x"],
              "relations": [{"kind": "uses", "to": "agent-harness", "quote": "q q q q", "page": 1}]}
    plan = {"raws": ["raw/printed-docs/2026-x.pdf", "raw/web-clips/x-post.md"], "hub": "series-x", "hub_row": 1,
            "areas_resolved": ["agents"], "question_updates": [], "create_concepts": [{"slug": "agent-harness", "mention": "Agent harness"}]}
    page = review.render_paper(rconf, claims, plan, {"series-x": "Series X"})
    assert "# Ada #621 – Harness2" in page
    assert "## Ada's Take" in page and "\n---\n\n## 01 In short" in page
    assert "source: arxiv:2610.14224" in page and "review: 621" in page
    assert "relations:\n  - {to: agent-harness, kind: uses}" in page
    assert "## 05 Limitations" in page and "Problem" in page and "My notes" not in page
    assert "Doubts" not in page                                               # an empty list leaves no heading
    assert "[Agent harness](agent-harness.md)" in page and "(p. 1)" in page


def test_idea_page_new_then_appended_once():
    rel = {"kind": "uses", "to": "agent-harness", "quote": "the harness matters", "page": 2}
    new = review.idea_page("agent-harness", {"name": "Agent harness", "definition": "The scaffolding around a model."},
                           ["agents"], "paper-a", "Ada #1 – A", rel, [])
    assert "type: idea" in new and "**One-liner:** The scaffolding" in new and "## Papers" in new
    again = review.idea_page("agent-harness", None, ["agents"], "paper-a", "Ada #1 – A", rel, [], existing_text=new)
    assert again.count("(paper-a.md)") == 1
    other = review.idea_page("agent-harness", None, ["agents"], "paper-b", "Ada #2 – B", rel,
                             [{"finding": "It helps", "stance": "supports", "quote": "the harness matters", "page": 2}],
                             existing_text=new + "\n## My notes\n\nmine\n")
    assert "(paper-b.md)" in other and other.index("## What papers found") < other.index("## My notes")


def test_source_id():
    assert review.source_id({"url": "https://arxiv.org/abs/2603.20617v2"}) == "arxiv:2603.20617"
    assert review.source_id({"url": "https://doi.org/10.1038/s41586-021-03819-2."}) == "doi:10.1038/s41586-021-03819-2"
    assert review.source_id({"url": ""}) == ""


def test_check_drops_unnamed_and_unknown_targets():
    claims = {"results": ["r"], "relations": [
        {"kind": "uses", "to": "רשת נוירונים", "quote": "a plug-and-play, recursive agent harnessing framework"},
        {"kind": "uses", "to": "agent-harness", "quote": "a plug-and-play, recursive agent harnessing framework"},
        {"kind": "uses", "to": "made-up-thing", "quote": "a plug-and-play, recursive agent harnessing framework"},
        {"kind": "extends", "to": "agent-harness", "quote": "Each candidate harness is executed on the same task"},
    ], "findings": [{"idea": "nowhere", "finding": "x", "quote": "Each candidate harness is executed on the same task"},
                    {"idea": "agent-harness", "finding": "y", "quote": "Each candidate harness is executed on the same task"}]}
    out, dropped = review.check(claims, PAGES, list(review.KINDS), known={"agent-harness"})
    assert [(r["kind"], r["to"]) for r in out["relations"]] == [("uses", "agent-harness"), ("extends", "agent-harness")]
    assert any("no English name" in d for d in dropped) and any("neither in the kb" in d for d in dropped)
    assert [f["idea"] for f in out["findings"]] == ["agent-harness"]


def test_idea_page_keeps_every_kind_of_one_paper():
    rels = [{"kind": "uses", "to": "x", "quote": "q one two three", "page": 1},
            {"kind": "extends", "to": "x", "quote": "q four five six", "page": 2}]
    page = review.idea_page("x", {"name": "X", "definition": "An x."}, [], "paper-a", "A", rels, [])
    assert "- Uses: [A](paper-a.md)" in page and "- Extends: [A](paper-a.md)" in page
    assert review.idea_page("x", None, [], "paper-a", "A", rels, [], existing_text=page) == page


def test_applies_only_to_a_pdf_with_its_post():
    row = {"raw": "raw/printed-docs/a.pdf", "scope": {"raws": ["raw/printed-docs/a.pdf", "raw/web-clips/a-post.md"]}}
    assert review.applies(row, "/kb/raw/printed-docs/a.pdf")
    assert not review.applies({"raw": "raw/printed-docs/a.pdf"}, "/kb/raw/printed-docs/a.pdf")
    assert not review.applies(dict(row, raw="raw/web-clips/a.md"), "/kb/raw/web-clips/a.md")


def test_render_paper_uses_course_key_under_a_course_hub():
    rconf = {"reviewer": "Ada", "title": review.DEFAULT_TITLE}
    claims = {"raw": "raw/x.pdf", "title": "T", "take": {}, "authors": ["Cat, Octo"], "co_reviewers": ["B: C"]}
    page = review.render_paper(rconf, claims, {"hub": "course-runi-ml", "hub_row": 2}, {})
    assert "course: course-runi-ml" in page and "series:" not in page
    assert "authors: [Cat Octo]" in page and "co_reviewers: [B C]" in page


def test_concept_slug_never_takes_a_page_type_prefix():
    assert review.concept_slug("Video models symbolic reasoning") == "models-symbolic-reasoning-video"
    assert review.concept_slug("Paper Bench") == "bench-paper"
    assert review.concept_slug("LLM as judge") == "llm-as-judge"
    out, _ = review.check({"results": ["r"], "relations": [
        {"kind": "uses", "to": "video-models-x", "quote": "a plug-and-play, recursive agent harnessing framework"}],
        "new_ideas": [{"slug": "video-models-x", "name": "Video models X", "definition": "A thing."}]},
        PAGES, list(review.KINDS), known=set())
    assert out["relations"][0]["to"] == "models-x-video" and out["new_ideas"][0]["slug"] == "models-x-video"
