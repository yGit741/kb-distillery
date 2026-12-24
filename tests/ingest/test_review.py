"""Review profile of full-digest (kb_distillery.ingest.review): quotes checked against the paper, page shape."""
from types import SimpleNamespace

import pytest

from kb_distillery.ingest import extract, review
from kb_distillery.vault import concepts as ledger_mod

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


def test_find_page_survives_markup_and_spans_pages():
    assert review.find_page("a plug-and-play, recursive agent harnessing framework", PAGES) == 1
    assert review.find_page("show gains of up to 11.5 points", PAGES) == 2
    assert review.find_page("for open worlds. Each candidate harness is executed", PAGES) == 1
    assert review.find_page("a sentence the paper never wrote at all", PAGES) is None
    assert review.find_page("Harness", PAGES) is None                         # too short to prove anything


def test_source_id():
    assert review.source_id({"url": "https://arxiv.org/abs/2603.20617v2"}) == "arxiv:2603.20617"
    assert review.source_id({"url": "https://doi.org/10.1038/s41586-021-03819-2."}) == "doi:10.1038/s41586-021-03819-2"
    assert review.source_id({"url": ""}) == ""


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


def test_stage_lines_reads_staged_first_and_skips_other_types(tmp_path):
    staging, wiki = tmp_path / "staging", tmp_path / "wiki"
    staging.mkdir(); wiki.mkdir()
    (wiki / "theme-a.md").write_text("---\ntype: topic\n---\n\n# A\n\n## Key concepts\n\n## Threads\n\nt\n")
    (wiki / "q-x.md").write_text("---\ntype: question\n---\n\n# X?\n")
    assert review.stage_lines(str(staging), str(wiki), "theme-a", "Key concepts", ["- [I](i.md)"])
    assert review.stage_lines(str(staging), str(wiki), "theme-a", "Key concepts", ["- [J](j.md)"])
    text = (staging / "theme-a.md").read_text()
    assert "## Key concepts\n\n- [I](i.md)\n- [J](j.md)\n\n## Threads" in text
    assert not review.stage_lines(str(staging), str(wiki), "q-x", "Related", ["- y"], only_type="idea")
    assert not review.stage_lines(str(staging), str(wiki), "missing", "Related", ["- y"])
    assert not (staging / "q-x.md").exists()


Q1 = "a plug-and-play, recursive agent harnessing framework"
Q2 = "Results on WorkBuddy-Bench show gains of up to 11.5 points"
Q3 = "executed on the same task under matched model and environment configurations"
TYPES = ["idea", "question", "resource", "math-tool"]


def _new(slug, name, type_, definition="It is a thing.", **more):
    return {"slug": slug, "name": name, "type": type_, "definition": definition, **more}


def _m(concept, role="main", kind="uses", quote=Q1, about=False, says="It matters here."):
    return {"concept": concept, "role": role, "kind": kind, "about": about, "says": says, "quote": quote}


def test_check_keeps_quoted_mentions_and_their_page():
    claims = {"title": "Harness2", "summary": "Agents edit their harness.", "areas": ["agents"],
              "mentions": [_m("recursive-agent-harnessing", kind="introduces", about=True), _m("workbuddy-bench", quote=Q2),
                           _m("improve-alone", kind="uses", quote=Q3), _m("nowhere"), _m("workbuddy-bench", role="passing")],
              "new_concepts": [_new("recursive-agent-harnessing", "Recursive agent harnessing", "idea"),
                               _new("workbuddy-bench", "WorkBuddy-Bench", "resource", scoring="Points."),
                               _new("improve-alone", "Can an agent improve without an answer key?", "question"),
                               _new("never-mentioned", "Never mentioned", "idea")]}
    out, dropped = review.check(claims, PAGES, TYPES)
    got = {m["concept"]: m for m in out["mentions"]}
    assert set(got) == {"recursive-agent-harnessing", "workbuddy-bench", "q-can-an-agent-improve-without-an-answer-key"}
    assert got["workbuddy-bench"]["page"] == 2 and got["workbuddy-bench"]["role"] == "main"
    assert got["recursive-agent-harnessing"]["about"] is True
    assert got["q-can-an-agent-improve-without-an-answer-key"]["kind"] == "addresses"     # the only kind a question takes
    assert set(out["new_concepts"]) == set(got) and any("nowhere" in d for d in dropped)
    assert out["concepts"] == ["agents"] and out["results"] == ["Agents edit their harness."]


def test_a_main_mention_without_its_quote_becomes_a_passing_one_only_if_named():
    claims = {"title": "T", "mentions": [_m("workbuddy-bench", quote="the paper never wrote this sentence", about=True),
                                         _m("made-up", quote="nor this other sentence at all"),
                                         _m("only-in-post", role="passing"), _m("gone", role="passing"),
                                         _m("q", quote="nor this question of the paper")],
              "new_concepts": [_new("workbuddy-bench", "WorkBuddy-Bench", "resource"), _new("made-up", "Made up", "idea"),
                               _new("only-in-post", "Self-refine", "idea"), _new("gone", "Gone thing", "idea"),
                               _new("q", "Is it so?", "question")]}
    out, _ = review.check(claims, PAGES, TYPES, post="The post compares it with self-refine.")
    assert {(m["concept"], m["role"], m["quote"], m["about"]) for m in out["mentions"]} == {
        ("workbuddy-bench", "passing", "", False), ("only-in-post", "passing", "", False)}


def test_only_declared_types_and_capped_introductions():
    claims = {"title": "T", "mentions": [_m("a", kind="introduces"), _m("b", kind="introduces"), _m("c", kind="introduces"), _m("r")],
              "new_concepts": [_new(s, f"Name {s}", "idea") for s in "abc"] + [_new("r", "Some bench", "resource")]}
    out, dropped = review.check(claims, PAGES, ["idea", "question"])
    assert [m["kind"] for m in out["mentions"]] == ["introduces", "introduces", "uses"]
    assert any("not one this kb declares" in d for d in dropped)


def test_a_known_name_is_reused_and_a_second_meaning_gets_its_own_slug():
    have = {"chain-of-thought": {"type": "idea", "name": "Chain of thought", "also": ["CoT"]},
            "gqa": {"type": "resource", "name": "GQA"}}
    find = ledger_mod.Ledger(have).find
    claims = {"title": "T", "mentions": [_m("cot-prompting"), _m("gqa")],
              "new_concepts": [_new("cot-prompting", "CoT", "idea"), _new("gqa", "GQA", "idea", "GQA (grouped query attention) shares keys.")]}
    out, _ = review.check(claims, PAGES, TYPES, have=have, find=find)
    assert [m["concept"] for m in out["mentions"]] == ["chain-of-thought", "gqa-idea"]
    assert list(out["new_concepts"]) == ["gqa-idea"]


def test_other_pages_and_reserved_prefixes_are_not_taken():
    claims = {"title": "T", "mentions": [_m("video-models-x"), _m("ada")],
              "new_concepts": [_new("video-models-x", "Video models X", "idea"), _new("ada", "Ada", "idea")]}
    out, _ = review.check(claims, PAGES, TYPES, taken={"ada"})
    assert [m["concept"] for m in out["mentions"]] == ["models-x-video", "ada-idea"]


def test_links_must_be_printed_in_the_paper():
    pages = ["Code: https://github.com/octocat/har\nness and https://github.com/octocat/other-repo."]
    assert review.printed_url("https://github.com/octocat/harness", pages)
    assert not review.printed_url("https://github.com/octocat/other", pages)          # only part of a longer address
    out, dropped = review.check({"title": "T", "links": [{"url": "https://github.com/octocat/harness", "what": "code"},
                                                         {"url": "https://github.com/octocat/invented", "what": "code"}]}, pages, TYPES)
    assert out["links"] == [{"url": "https://github.com/octocat/harness", "what": "code"}]
    assert any("not printed" in d for d in dropped)


def test_the_prompt_offers_declared_types_known_names_and_the_acronym_rule():
    led = ledger_mod.Ledger({"clip": {"type": "resource", "name": "CLIP", "definition": "A model."}})
    ctx = review.context_block(_cfg(types={"areas": ["agents"]}), "We use CLIP.", {"lora": {"type": "idea", "name": "LoRA"}}, led)
    text = review.prompt_instructions({"reviewer": "Ada"}, ["idea", "question"], ctx)
    assert "- clip [resource, waiting]: CLIP: A model." in text and "- lora [idea, page]: LoRA" in text
    assert text.index("- clip") < text.index("- lora")                              # what the paper names comes first
    assert "`math-tool`" not in text and "Spell out every acronym" in text and "{" + "types}" not in text


def test_review_page_sections_in_order_without_numbers():
    claims = {"raw": "raw/printed-docs/2026-x.pdf", "title": "Harness2", "review": 621, "review_date": "2026-11-27",
              "url": "https://arxiv.org/abs/2610.14224", "authors": ["Octo Cat"], "organizations": ["Cat Lab"], "year": 2026,
              "take": {"verdict": "Practical.", "liked": ["Open code"], "doubts": [], "own_work": []},
              "summary": "Agents edit their harness.", "method": "M.", "results": ["Agents edit their harness.", "It works."],
              "results_table": [{"benchmark": "WB", "setup": "k=1", "base": "64.2", "result": "75.7"}],
              "figure": {"ref": "figure:abc/p0002/1", "label": "Figure 1", "caption": "The loop."},
              "limitations": ["Cost."], "links": [{"url": "https://github.com/octocat/x", "what": "code"}]}
    plan = {"raws": ["raw/printed-docs/2026-x.pdf", "raw/web-clips/x-post.md"], "hub": "series-x", "hub_row": 1,
            "areas_resolved": ["agents"]}
    page = review.render_paper({"reviewer": "Ada", "title": review.DEFAULT_TITLE}, claims, plan, {"series-x": "Series X"})
    heads = [line[3:] for line in page.splitlines() if line.startswith("## ")]
    assert heads == ["Ada's take", "How it works", "What it found", "Limits", "External links"]
    assert "# Ada #621 – Harness2\n\n> Row 1 of [Series X](series-x.md)\n\nAgents edit their harness.\n\n## Ada's take" in page
    assert "organizations: [Cat Lab]" in page and "source: arxiv:2610.14224" in page
    assert "![Figure 1](figure:abc/p0002/1)\n\nThe loop." in page and page.count("Agents edit") == 1
    assert "[Paper](https://arxiv.org/abs/2610.14224)" in page and "[Code](https://github.com/octocat/x)" in page
    assert "Doubts" not in page


def test_a_method_is_an_idea_and_its_rivals_are_not_its_names():
    def item(name, definition, also=()):
        return {"name": name, "what": "model", "definition": definition, "also_called": list(also), "kind": "uses", "says": "Compared.", "quote": Q3}
    claims = {"title": "T", "resources": [item("SimCLR", "Self-supervised contrastive learning methods that use augmented views."),
                                          item("Qwen2.5-7B", "A family of language models trained with a new method.", ["Qwen3-1.7B", "MoCo v2"])]}
    out, _ = review.check(claims, PAGES, TYPES)
    assert out["new_concepts"]["simclr"]["type"] == "idea"
    assert out["new_concepts"]["qwen"]["type"] == "resource" and out["new_concepts"]["qwen"]["also"] == ["Qwen2.5-7B", "Qwen3-1.7B"]


def test_an_example_item_must_be_printed_in_the_paper():
    claims = {"title": "T", "mentions": [_m("a"), _m("b")], "new_concepts": [
        _new("a", "Bench A", "resource", example="How many legs has a chair?"), _new("b", "Bench B", "resource", example=Q3)]}
    out, _ = review.check(claims, PAGES, TYPES)
    assert not out["new_concepts"]["a"]["example"] and out["new_concepts"]["b"]["example"] == Q3


def test_a_paper_reviewed_twice_has_both_numbers_and_both_posts(tmp_path):
    for n in (1, 2):
        (tmp_path / f"p{n}.md").write_text(f"Post number {n}.")
    assert [p.strip() for p in review.posts_of(["a.pdf", "p1.md", "p2.md"], str(tmp_path))] == ["Post number 1.", "Post number 2."]
    claims = {"title": "T", "review": 142, "other_reviews": ["247", 142]}
    review._tidy(claims)
    assert review.page_title({"reviewer": "Ada", "title": review.DEFAULT_TITLE}, claims) == "Ada #142, 247 \u2013 T"


def test_the_table_is_short_and_its_long_cells_are_found():
    claims = {"title": "T", "results_table": [{"benchmark": f"b{n}", "setup": "word " * 12, "result": "1"} for n in range(6)]}
    review._tidy(claims)
    assert len(claims["results_table"]) == review.MAX_ROWS
    assert len(review._fields(claims)[("results_table.setup", 3)].split()) == 12


def test_a_figure_always_says_where_it_is_from():
    claims = {"title": "T", "raw": "a.pdf", "figure": {"ref": "figure:ab/p0002/1", "label": "", "caption": "", "page": 2}}
    assert "(figure:ab/p0002/1)\n\nA figure from the paper, page 2." in review.render_paper({"reviewer": "Ada", "title": "{title}"}, claims, {}, {})


@pytest.mark.parametrize("text, want", [
    ("![F](figure:x/1)\n\n(a) left\n\n![F](figure:x/2)\n\n(b) right\n\nFigure 6: All of it.\n\nText.", "Figure 6: All of it."),
    ("![F](figure:x/1)\n**Fig. 2.** Curves [!](mark:x/1) of $D^*$.", "Fig. 2. Curves of $D^*$."),
    ("![F](figure:x/1)\n\n" + "A paragraph of the paper that goes on for a while and is no caption. " * 2 + "\n\nFigure 3: Another one.", ""),
    ("Figure 1: Above.\n\n![F](figure:x/1)", "Figure 1: Above.")])
def test_a_missing_caption_is_read_from_the_page(text, want):
    from kb_distillery.ingest.extract import printed_caption
    assert printed_caption(text, "figure:x/1") == want


def test_a_known_type_wins_over_how_a_definition_sounds():
    item = {"name": "SimCLR", "what": "model", "definition": "A framework for contrastive learning.", "kind": "uses", "says": "Tested."}
    for have, t in (({}, "idea"), ({"simclr": {"type": "resource", "name": "SimCLR"}}, "resource")):
        claims, _ = review.check({"title": "T", "mentions": [], "resources": [dict(item)]}, ["We use SimCLR."], ["idea", "resource"], have=have)
        assert [m["concept"] for m in claims["mentions"]] == ["simclr"]
        assert not have or not claims["new_concepts"]
        assert have or claims["new_concepts"]["simclr"]["type"] == t
    assert not review.is_method("An LLM from a lab that uses chain-of-thought techniques")


def test_introduces_a_known_idea_only_when_the_paper_says_so():
    have = {"dropout": {"type": "idea", "name": "Dropout"}}
    for text, kind in (("We apply Dropout to every layer of the network.", "uses"), ("We introduce Dropout, a way to regularize networks.", "introduces")):
        claims, _ = review.check({"title": "T", "other_reviews": [512], "mentions": [
            {"concept": "dropout", "role": "main", "kind": "introduces", "says": "S.", "quote": text}]}, [text], ["idea"], have=have, post="see 512")
        assert claims["mentions"][0]["kind"] == kind and claims["other_reviews"] == []


def test_a_sentence_about_a_figure_is_not_its_caption():
    a, b = "](figure:a/p0001/1)", "](figure:a/p0001/2)"
    assert extract.printed_caption(f"![Figure{a}\n\nFigure 5 shows that the loss falls quickly at first.", "figure:a/p0001/1") == ""
    above = f"Figure 1: First.\n\n![Figure{a}\n\nFigure 2: Second.\n\n![Figure{b}"
    assert extract.printed_caption(above, "figure:a/p0001/1") == "Figure 1: First."


def test_a_caption_that_starts_a_sentence_once_its_marks_are_gone():
    for line in ("**Figure 2** overview of our method.", "Figure 3 [!](mark:x/1) the loss curves."):
        text = extract.printed_caption(f"![F](figure:x/1)\n\n![F](figure:x/2)\n\n{line}", "figure:x/1")
        assert not text or extract._CAPTION.match(text)
    below = "![A](figure:x/1)\n\n(a) left\n\nFigure 1: a.\n\n![B](figure:x/2)\n\nFigure 2: b."
    assert [extract.printed_caption(below, f"figure:x/{i}") for i in (1, 2)] == ["Figure 1: a.", "Figure 2: b."]


def test_a_version_of_a_known_idea_is_that_idea():
    claims, _ = review.check({"title": "T", "mentions": [], "resources": [{"name": "MoCo v3", "what": "model", "definition": "A model.", "says": "Used."}]},
                             ["We use MoCo v3."], ["idea", "resource"], have={"moco": {"type": "idea", "name": "MoCo"}})
    assert [m["concept"] for m in claims["mentions"]] == ["moco"] and not claims["new_concepts"]
