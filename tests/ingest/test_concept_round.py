"""The recheck round and the page writer of a review kb, with a fake model and a fake web."""
import json
import urllib.error
from types import SimpleNamespace

import pytest

from kb_distillery import llm
from kb_distillery.ingest import concept_links, concept_pages, concept_round, concept_write, paths, review
from kb_distillery.ingest.concept_names import name_pattern
from kb_distillery.vault import concepts
from tests.ingest.test_review_digest import BENCH, Q, _m, kb  # noqa: F401  (kb is a fixture)


@pytest.fixture
def lab(kb, monkeypatch):  # noqa: F811
    """The digest kb plus texts of the papers, a model that answers from `lab.answers` and no web."""
    titles = lambda: {p.stem: p.read_text().split("\n# ", 1)[1].split("\n")[0] for p in (kb.root / "wiki").glob("*.md")}  # noqa: E731
    texts = {}
    monkeypatch.setattr(concept_round, "ROOT", str(kb.root))
    monkeypatch.setattr(paths, "ROOT", str(kb.root))
    monkeypatch.setattr(concept_round, "wiki_titles", titles)
    monkeypatch.setattr(paths, "wiki_titles", titles)
    monkeypatch.setattr(concept_round, "subprocess", SimpleNamespace(run=lambda *_a, **_k: kb.lint))
    monkeypatch.setattr(concept_round, "texts_of", lambda raws, root=None: ([texts.get(raws[0], Q)], ""))
    monkeypatch.setattr(concept_write.extract, "transcript_figures", lambda *_a: [])
    kb.asked, kb.answers, kb.texts = [], [], texts

    def run(reqs, backend=None, **_k):
        kb.asked += [r.prompt for r in reqs]
        return [llm.Result(id=r.id, text=json.dumps(kb.answers.pop(0)), usd=0.1) for r in reqs]
    monkeypatch.setattr(llm, "run", run)
    kb.review = lambda n: next(s for s in kb.pages() if s.startswith("paper-") and f"-n{n}" in s)
    kb.ledger = lambda: concepts.load(str(kb.root))
    return kb


NOTHING = {"merge": [], "split": []}
GQA_Q = {"slug": "gqa", "name": "GQA", "type": "idea", "definition": "Grouped-query attention shares keys.", "area": "agents"}


def _raw(n):
    return f"raw/printed-docs/2026-n{n}.pdf"


def test_a_waiting_name_found_in_another_review_earns_its_page(lab):
    lab.digest(1, [_m("bench")], [BENCH])
    lab.digest(2, [], [])
    lab.texts[_raw(2)] = "We also test on the Bench tasks and win."
    lab.answers += [{"same": [{"review": lab.review(2), "says": "It wins on Bench.", "main": True, "kind": "uses",
                               "quote": "We also test on the Bench tasks"}]}]
    before = {p: lab.page(p) for p in lab.pages()}
    assert concept_round.recheck() == 0
    assert before == {p: lab.page(p) for p in lab.pages()} and "[page 1]" in lab.asked[0]        # a proposal, no page
    assert concept_round.apply() == 0
    page = lab.page("bench")
    assert page.count("Ada #") == 2 and "“We also test on the Bench tasks” (p. 1)" in page
    assert "[Bench](bench.md)" in lab.page(lab.review(1)) and "to: bench" in lab.page(lab.review(2))
    assert "[Bench](bench.md)" in lab.page("theme-agents")


def test_a_quote_the_paper_does_not_hold_makes_a_passing_mention_and_a_checked_pair_is_not_asked_again(lab):
    lab.digest(1, [_m("bench")], [BENCH])
    lab.digest(2, [], [])
    lab.texts[_raw(2)] = "Bench is a wooden seat."
    lab.answers += [{"same": [{"review": lab.review(2), "says": "Named.", "main": True, "quote": "words that are not in it"},
                              {"review": "paper-unknown", "says": "x"}]}]
    concept_round.recheck()
    items = json.loads((lab.root / ".local/concepts/proposal.json").read_text())["items"]
    assert [(x["review"], x["role"]) for x in items] == [(lab.review(2), "passing")]
    asked = len(lab.asked)
    concept_round.recheck()
    assert len(lab.asked) == asked                                                               # nothing left to ask


def test_merges_wait_for_a_yes_and_a_no_is_remembered(lab):
    other = {**BENCH, "slug": "bench-suite", "name": "Bench suite"}
    lab.digest(1, [_m("bench")], [BENCH])
    lab.digest(2, [_m("gqa")], [GQA_Q])
    lab.digest(3, [_m("bench-suite", "main")], [other])
    merge = {"merge": [{"from": "bench-suite", "into": "bench", "why": "Same tasks."}], "split": []}
    lab.texts.update({_raw(n): "nothing" for n in (1, 2, 3)})
    lab.answers += [merge]
    concept_round.recheck()
    assert concept_round.apply() == 0 and "bench" not in lab.pages()                             # not accepted: nothing merged
    assert concept_round.apply(accept="zz") == 1
    assert concept_round.apply(accept="g1") == 0
    assert "Ada #1" in lab.page("bench") and "Ada #3" in lab.page("bench") and "Also called: Bench suite." in lab.page("bench")
    assert "bench-suite" not in lab.ledger().concepts


def test_a_rejected_merge_is_not_proposed_again(lab):
    lab.digest(1, [_m("bench"), _m("bench-suite", "main")], [BENCH, {**BENCH, "slug": "bench-suite", "name": "Bench suite"}])
    lab.texts[_raw(1)] = "nothing"
    merge = {"merge": [{"from": "bench-suite", "into": "bench", "why": "Same."}], "split": []}
    lab.answers += [merge, merge]
    concept_round.recheck()
    assert concept_round.apply(reject="g1") == 0
    concept_round.recheck()
    assert json.loads((lab.root / ".local/concepts/proposal.json").read_text())["items"] == []
    assert lab.ledger().concepts["bench-suite"]["apart"] == ["bench"]


def test_a_split_gives_each_meaning_its_own_reviews(lab):
    for n in (1, 2, 3):
        lab.digest(n, [_m("bench", says=f"Says {n}.")], [BENCH])
    r = [lab.review(n) for n in (1, 2, 3)]
    split = {"split": [{"concept": "bench", "why": "Two.", "meanings": [
        {"name": "Bench", "definition": "A set of tasks.", "reviews": [r[0], r[1]]},
        {"name": "Bench chair", "definition": "A seat.", "reviews": [r[2]]}]}]}
    lab.texts.update({_raw(n): "nothing" for n in (1, 2, 3)})
    lab.answers += [split]
    concept_round.recheck()
    assert concept_round.apply(accept="s1") == 0
    led = lab.ledger()
    assert {m["review"] for m in led.of("bench")} == set(r[:2]) and [m["review"] for m in led.of("bench-chair")] == [r[2]]
    assert "Ada #3" not in lab.page("bench") and "without a page yet: Bench chair." in lab.page(r[2])
    assert "to: bench" not in lab.page(r[2])


def test_apply_refuses_after_another_digest_and_puts_everything_back_when_lint_fails(lab):
    lab.digest(1, [_m("bench")], [BENCH])
    lab.digest(2, [], [])
    lab.texts[_raw(2)] = "The Bench tasks."
    lab.answers += [{"same": [{"review": lab.review(2), "says": "Named."}]}]
    concept_round.recheck()
    lab.lint.returncode = 1
    old, pages = lab.ledger().dump(), {p: lab.page(p) for p in lab.pages()}
    assert concept_round.apply() == 1 and lab.ledger().dump() == old and pages == {p: lab.page(p) for p in lab.pages()}
    lab.lint.returncode = 0
    lab.digest(3, [_m("bench")])
    assert concept_round.apply() == 1


def test_short_capital_names_are_matched_as_written():
    p = concept_round.name_pattern(["Evolution strategies (ES)"])
    assert p.search("we use ES here") and p.search("Evolution  Strategies") and not p.search("los datos es una")
    assert concept_round.name_pattern(["GSM8K"]).search("on GSM8K, we") and concept_round.name_pattern(["x"]) is None


def test_a_work_only_cited_in_the_references_is_no_mention():
    pages = ["We use LoRA here.\n\n## References\n\nHu et al. Bench: a test.", "More cites, Bench again.\n\nA Proofs\n\nBench in the appendix."]
    look = concept_round.name_pattern
    assert len(concept_round.passages(look(["LoRA"]), pages, "")) == 1
    found = concept_round.passages(look(["Bench"]), pages, "")
    assert len(found) == 1 and found[0].startswith("[page 2]") and "again" not in found[0]


def test_a_name_inside_a_link_is_no_mention():
    look = name_pattern(["arXiv"])
    links = ("arXiv:2005.10242v10 [cs.LG] 7 Nov 2022. Paper: https://arxiv.org/abs/2005.10242 (or arxiv.org/pdf/2005.10242). "
             "J. Doe. Some work. arXiv preprint, 2020.")
    assert concept_round.passages(look, [links], "See https://arxiv.org/abs/2005.10242.") == []
    found = concept_round.passages(look, [links + " We train on 1.7 million arXiv articles."], "")
    assert len(found) == 1 and "million arXiv articles" in found[0]
    assert len(concept_round.passages(look, ["We crawl arXiv: 1.7M papers in all."], "")) == 1
    assert len(concept_round.passages(name_pattern(["Llama"]), ["Llama is at github.com/meta/llama and we tune Llama."], "")) == 1


def test_a_long_caption_is_cut_to_its_first_sentence():
    long = "Figure 6: Trends of the model on tests, e.g. AMC. The darker lines are smoothed using a sliding window whose size is five percent of all of the steps taken in training."
    assert review.short_caption(long) == "Figure 6: Trends of the model on tests, e.g. AMC."
    assert review.short_caption("Fig. 2. One. Two is short.") == "Fig. 2. One. Two is short."


def _answer(*texts, **kw):
    return {"sentences": [t if isinstance(t, dict) else {"text": t, "from": [], "general": True} for t in texts], **kw}


def _written(lab, *more, **kw):
    r = lab.review(1)
    return _answer({"text": "Bench is a set of tasks.", "from": [r]}, {"text": "It matters.", "from": [r]}, "It is common.",
                   {"text": "It has flaws.", "from": [r]}, *more, **kw)


def test_the_opening_is_written_once_and_again_only_when_a_main_reference_changes(lab):
    lab.digest(1, [_m("bench")], [BENCH])
    lab.digest(2, [_m("bench")], [])
    lab.texts.update({_raw(1): "Bench item: how many legs has a chair? " + Q, _raw(2): Q})
    lab.answers += [_written(lab, example="how many legs has a chair?", scoring="One point each.", used_for="")]
    assert concept_write.write(links=False) == 0
    page = lab.page("bench")
    assert "# Bench\n\nBench is a set of tasks. It matters. It is common (general knowledge). It has flaws.\n" in page
    assert "## An example\n\nhow many legs has a chair?" in page and "One point each." in page and "Points." not in page
    assert page.count("## Main references") == 1 and "A set of tasks." not in page
    assert concept_write.write(links=False) == 0 and len(lab.asked) == 1
    lab.digest(3, [_m("bench", "passing", "Named.")])
    concept_write.write(links=False)
    assert len(lab.asked) == 1                                                                   # a passing mention changes nothing
    lab.digest(4, [_m("bench")])
    lab.answers += [_written(lab)]
    concept_write.write(links=False)
    assert len(lab.asked) == 2 and "Ada #4" in lab.page("bench")


def test_text_changed_by_hand_is_left_alone(lab):
    for n in (1, 2):
        lab.digest(n, [_m("bench")], [BENCH])
    path = lab.root / "wiki" / "bench.md"
    path.write_text(path.read_text().replace("A set of tasks.", "My own words."))
    assert concept_write.write(links=False) == 0 and lab.asked == []
    lab.answers += [_written(lab)]
    assert concept_write.write(links=False, force=True) == 0 and "My own words." not in lab.page("bench")


def test_a_bad_answer_is_asked_again_and_then_the_old_text_stays(lab):
    for n in (1, 2):
        lab.digest(n, [_m("gqa", about=True)], [GQA_Q])
    r = lab.review(1)
    bad = _answer(*[{"text": "GQA is good.", "from": [r]}] * 4)
    lab.answers += [bad, bad]
    assert concept_write.write(links=False) == 1
    assert "full name of GQA" in lab.asked[1] and "Grouped-query attention shares keys." in lab.page("gqa")
    f = {"latex": "a=b", "symbols": {"a": "one", "b": "two"}, "from": r}
    good = _answer(*[{"text": "GQA (grouped-query attention) is good.", "from": [r]}] * 4, visual="formula", formula=f)
    lab.answers += [good]
    assert concept_write.write(links=False) == 0
    assert "$$\na=b\n$$" in lab.page("gqa") and "From [Ada #1" in lab.page("gqa")


def test_an_example_that_no_paper_holds_is_left_out(lab):
    for n in (1, 2):
        lab.digest(n, [_m("bench")], [{**BENCH, "scoring": ""}])
    lab.answers += [_written(lab, example="an example the model made up here")]
    concept_write.write(links=False)
    assert "## An example" not in lab.page("bench")


@pytest.mark.parametrize("text, template", [
    ("Your code should pass these tests: `{tests}`", True), ("Tell me a bio of <entity>", True), ("[TITLE] text [METHOD] text", True),
    ("Who is the author of [X]?", True), ("Answer in curly brackets e.g., {10}.", False), ("Let $\\frac{abc}{def} = 2^{n}$.", False),
    ("Is it (A) yes or [B] no, with x < y and y > z?", False), ("std::vector<int> x; #include <vector>", False), ("<div><span>Hi</span>", False),
    ('print(f"{name}")', False), ("Paris is the [MASK] of France.", False), ("<image> What is on the table?", False), ("I am a [NOUN PHRASE].", True)])
def test_a_template_is_no_example_item(text, template):
    assert bool(concept_write.TEMPLATE.search(text)) is template


# ---------- links ----------

def _web(pages):
    def get(url):
        if url not in pages:
            raise urllib.error.URLError("no such page")
        title, about = pages[url]
        return (f'<html><head><title>{title}</title><meta property="og:description" content="{about}"></head></html>'.encode(),
                "text/html", url)
    return get


PAPER = ("We test on GSM8K (https://github.com/octocat/gsm8k-tools) and release our code at https://github.com/octocat/ourmethod.\n"
         "References: Cobbe et al. Training verifiers to solve math word problems, GSM8K. arXiv:2110.14168, 2021.")


def _find(pages, record, papers=((PAPER,),), **kw):
    names = ["GSM8K"]
    return concept_links.find({"type": "resource", "name": "GSM8K"}, names, concept_round.name_pattern(names), papers,
                              get=_web(pages), records=lambda _cid: record, **kw)


def test_links_are_opened_matched_and_labelled():
    pages = {"https://arxiv.org/abs/2110.14168": ("[2110.14168] Training Verifiers", "Models fail. We introduce GSM8K, a dataset."),
             "https://github.com/octocat/ourmethod": ("GitHub - octocat/ourmethod: Our method", "Our method, tested on GSM8K."),
             "https://github.com/octocat/gsm8k-tools": ("GitHub - octocat/gsm8k-tools", "Tools."),
             "https://huggingface.co/datasets/octocat/gsm8k": ("octocat/gsm8k · Datasets", "")}
    got = _find(pages, {"code": ["https://github.com/octocat/grade-school"], "datasets": ["octocat/gsm8k", "octocat/other"]})
    assert [(x["label"], x["url"]) for x in got] == [("Original paper", "https://arxiv.org/abs/2110.14168"),
                                                     ("Code", "https://github.com/octocat/gsm8k-tools"),
                                                     ("Dataset", "https://huggingface.co/datasets/octocat/gsm8k")]
    assert "unofficial" in got[1]["note"] and got[0]["note"] == "Training Verifiers"
    pages["https://github.com/octocat/grade-school"] = ("GitHub - octocat/grade-school", "")
    got = _find(pages, {"code": ["https://github.com/octocat/grade-school"], "datasets": ["octocat/gsm8k"]})
    assert got[1]["url"].endswith("grade-school") and "unofficial" not in got[1]["note"]      # its owner uploaded the dataset
    pages["https://github.com/hubot/course"] = ("GitHub - hubot/course: final project", "")
    got = _find(pages, {"code": ["https://github.com/hubot/course"], "datasets": ["octocat/gsm8k"]})
    assert not any("course" in x["url"] for x in got)
    pages["https://github.com/hubot/course"] = ("GitHub - hubot/course: Training Verifiers | 2021", "")
    assert any("course" in x["url"] for x in _find(pages, {"code": ["https://github.com/hubot/course"]}))


@pytest.mark.parametrize("title, about, ok", [
    ("Knowledge Distillation of Transformer-based Language Models Revisited", "We revisit it.", False),
    ("Knowledge Distillation: A Survey", "We introduce knowledge distillation.", False),
    ("Better students", "We propose a knowledge distillation framework for small models.", False),
    ("Knowledge distillation: teaching small networks", "", True),
    ("Teaching small networks", "In this paper we introduce knowledge distillation (KD), a way to train.", True)])
def test_only_the_paper_that_brings_a_concept_is_its_original_paper(title, about, ok):
    pattern = concept_round.name_pattern(["Knowledge distillation"])
    assert concept_links.introduces(pattern, {"title": title, "about": about}, False) is ok


@pytest.mark.parametrize("name, about, ok", [
    ("Direct preference optimization", "We introduce Multi-Image Augmented Direct Preference Optimization (MIA-DPO), a method.", False),
    ("Self-attention", "In this paper, we present focal self-attention, a new mechanism.", False),
    ("Mixture of Experts", "We present OctoMoE, a strong Mixture of Experts (MoE) language model.", False),
    ("Self-attention", "We propose an adapter for the mechanism called self-attention.", False),
    ("Self-attention", "We introduce a faster variant of the mechanism called self-attention.", False),
    ("Self-attention", "We propose a new method called self-attention, which relates positions.", True),
    ("Direct preference optimization", "We introduce the novel approach Direct Preference Optimization (DPO).", True)])
def test_the_paper_of_a_version_is_not_the_original_paper_of_the_idea(name, about, ok):
    pattern = concept_round.name_pattern([name])
    assert concept_links.introduces(pattern, {"title": "T", "about": about}, False) is ok


@pytest.mark.parametrize("names, path, ok", [
    (["Llama"], "meta-llama/Llama-3.1-8B-Instruct", True), (["Llama"], "octocat/Llama-3_3-Nemotron-Super-49B-v1", False),
    (["OlympiadBench"], "datasets/octocat/OlympiadBench", True), (["Olympiad Bench"], "datasets/octocat/olympiad-bench-imo-boxed-825", False),
    (["Qwen"], "Qwen/Qwen2.5-VL-3B-Instruct", True), (["GSM8K"], "datasets/openai/gsm8k", True), (["MATH"], "datasets/octocat/MATH-500", True)])
def test_a_link_to_something_built_from_the_concept_is_refused(names, path, ok):
    assert concept_links.is_itself(names, "https://huggingface.co/" + path) is ok


def test_addresses_are_cleaned():
    t = concept_links._tidy
    assert t("https://doi.org/10.48550/arXiv.2303.08774.[46") == "https://arxiv.org/abs/2303.08774"
    assert t("github.com/octocat/x/blob/main/a.py") == "https://github.com/octocat/x"
    assert concept_links.kind_of("https://api.semanticscholar.org/CorpusID:1") == ""


def test_a_paragraph_of_very_long_sentences_is_refused(lab):
    for n in (1, 2):
        lab.digest(n, [_m("bench")], [BENCH])
    long = _answer(*[{"text": "Bench " + "very " * 50 + "long.", "from": [lab.review(1)]}] * 4)
    lab.answers += [long, _written(lab)]
    assert concept_write.write(links=False) == 0 and "too long" in lab.asked[1]


def test_a_page_that_does_not_open_or_only_uses_the_concept_is_no_link():
    pages = {"https://arxiv.org/abs/2110.14168": ("Another paper", "We reach 90 percent on GSM8K.")}
    assert _find(pages, {}) == []


def test_a_link_added_by_hand_stays(lab):
    for n in (1, 2):
        lab.digest(n, [_m("bench")], [BENCH])
    text = lab.page("bench") + "\n## External links\n\n- [Mine](https://example.com/mine)\n"
    one = {"links": [{"label": "Code", "url": "https://github.com/octocat/bench", "note": "octocat/bench"}]}
    text = concept_pages.put_links(text, one)
    assert "octocat/bench" in text and "Mine" in text
    text = concept_pages.put_links(text, {}, was=one["links"])
    assert "octocat/bench" not in text and "Mine" in text


def _found(lab):
    lab.digest(1, [_m("bench")], [BENCH])
    lab.digest(2, [], [])
    lab.texts[_raw(2)] = "The Bench tasks."
    lab.answers += [{"same": [{"review": lab.review(2), "says": "Named."}]}]


def _items(lab):
    return json.loads((lab.root / ".local/concepts/proposal.json").read_text())["items"]


def test_a_second_recheck_keeps_what_the_first_one_found(lab):
    _found(lab)
    concept_round.recheck()
    concept_round.recheck()
    assert len(lab.asked) == 1 and [x["review"] for x in _items(lab)] == [lab.review(2)]
    assert concept_round.apply() == 0 and "bench" in lab.pages()


def test_a_digest_during_the_recheck_makes_its_proposal_stale(lab, monkeypatch):
    _found(lab)
    run = llm.run

    def slow(reqs, **k):
        lab.digest(3, [_m("bench")])
        return run(reqs, **k)
    monkeypatch.setattr(llm, "run", slow)
    concept_round.recheck()
    assert concept_round.apply() == 1
    monkeypatch.setattr(llm, "run", run)
    lab.answers += [NOTHING]
    concept_round.recheck()
    assert concept_round.apply() == 0 and {m["review"] for m in lab.ledger().of("bench")} == {lab.review(n) for n in (1, 2, 3)}


def test_limit_asks_about_names_first(lab):
    _found(lab)
    lab.digest(3, [_m("gqa")], [GQA_Q])
    lab.digest(4, [_m("other")], [{**GQA_Q, "slug": "other", "name": "Other idea"}])
    concept_round.recheck(limit=1)
    assert len(lab.asked) == 1 and "Concept: Bench" in lab.asked[0]


@pytest.mark.parametrize("change", ["digest", "hand"])
def test_a_page_that_changed_during_the_calls_is_not_overwritten(lab, monkeypatch, change):
    for n in (1, 2):
        lab.digest(n, [_m("bench")], [BENCH])
    lab.answers += [_written(lab)]
    run, path = llm.run, lab.root / "wiki" / "bench.md"

    def slow(reqs, **k):
        if change == "digest":
            lab.digest(3, [_m("bench"), _m("gqa")], [GQA_Q])
        else:
            path.write_text(path.read_text().replace("## Main references", "My own words.\n\n## Main references"))
        return run(reqs, **k)
    monkeypatch.setattr(llm, "run", slow)
    concept_write.write(links=False)
    if change == "digest":
        assert "gqa" in lab.ledger().concepts and len(lab.ledger().of("bench")) == 3
    else:
        assert "My own words." in path.read_text()


def test_a_page_from_before_the_hash_was_kept_is_written_but_not_one_changed_by_hand(lab):
    for n in (1, 2):
        lab.digest(n, [_m("bench")], [BENCH])
    c, page, titles = {**lab.ledger().concepts["bench"]}, lab.page("bench"), paths.wiki_titles()
    c.pop("written")
    assert not concept_write.by_hand(c, page, titles)
    assert concept_write.by_hand(c, page.replace("## Main references", "Mine.\n\n## Main references"), titles)


def test_a_link_line_changed_by_hand_stays_and_is_not_repeated():
    old = {"label": "Code", "url": "https://github.com/octocat/x", "note": "octocat/x"}
    page = "# T\n\nText.\n\n## External links\n\n- [Code](https://github.com/octocat/x): octocat/x (my fork is better)\n"
    got = concept_pages.put_links(page, {"links": [old]}, [old])
    assert got.count("](https://github.com/octocat/x)") == 1 and "my fork is better" in got
    assert "octocat/x" not in concept_pages.put_links(page.replace(" (my fork is better)", ""), {}, [old])


@pytest.mark.parametrize("code, stays", [(None, True), (503, True), (404, False)])
def test_links_stay_when_the_network_fails_but_not_when_the_page_is_gone(code, stays):
    old = [{"label": "Code", "url": "https://github.com/octocat/gsm8k-tools", "note": "octocat/gsm8k-tools"}]

    def get(url):
        raise urllib.error.HTTPError(url, code, "no", {}, None) if code else urllib.error.URLError("offline")
    names = ["GSM8K"]
    got = concept_links.find({"type": "resource"}, names, concept_round.name_pattern(names), [[PAPER]], get=get,
                             records=lambda _c: {}, was=old)
    assert got == (old if stays else [])


def test_a_busy_site_is_asked_once_more_and_other_uploads_are_not_opened(monkeypatch):
    waited, asked = [], []
    monkeypatch.setattr(concept_links.time, "sleep", waited.append)
    monkeypatch.setattr(concept_links, "_gave_up", set())
    pages = {"https://arxiv.org/abs/2110.14168": ("Training Verifiers", "We introduce GSM8K, a dataset."),
             "https://huggingface.co/datasets/octocat/gsm8k": ("octocat/gsm8k", "")}

    def get(url):
        asked.append(url)
        if "huggingface" in url and asked.count(url) == 1:
            raise urllib.error.HTTPError(url, 429, "busy", {"Retry-After": "7"}, None)
        return _web(pages)(url)
    names = ["GSM8K"]
    got = concept_links.find({"type": "resource", "name": "GSM8K"}, names, concept_round.name_pattern(names), [[PAPER]], get=get,
                             records=lambda _c: {"datasets": [f"octocat/other-{i}" for i in range(40)] + ["octocat/gsm8k"]})
    assert waited == [7] and not any("other" in u for u in asked)
    assert [x["label"] for x in got] == ["Original paper", "Dataset"]


def test_a_site_that_keeps_refusing_is_left_alone_for_the_run(monkeypatch):
    waited, asked, failed = [], [], set()
    monkeypatch.setattr(concept_links.time, "sleep", waited.append)
    monkeypatch.setattr(concept_links, "_gave_up", set())

    def get(url):
        asked.append(url)
        raise urllib.error.HTTPError(url, 429, "busy", {}, None)
    for n in range(3):
        assert concept_links.open_page(f"https://huggingface.co/octocat/m{n}", get, failed) is None
    assert waited == [concept_links.BUSY_S] and len(asked) == 2 and len(failed) == 3


def _citing(text, refs):
    return [f"{text}\n\nReferences\n{refs}"]


COBBE = "Karl Cobbe, Ada Doe. Training verifiers to solve math word problems. arXiv:2110.14168, 2021."


def test_the_work_two_papers_cite_after_a_name_is_its_original_paper():
    look = concept_round.name_pattern(["GSM8K"])
    by_name = _citing("We test on GSM8K (Cobbe et al., 2021).", f"John Cobb. Other. arXiv:1901.00001, 2019.\n{COBBE}")
    by_number = _citing("We test on the GSM8K benchmark [2], and MATH [1].", f"[1] Dan Roe. MATH. arXiv:2103.03874, 2021.\n[2] {COBBE}\n[3] X.")
    other = _citing("GSM8K [1]", "[1] Dan Roe. MATH. arXiv:2103.03874, 2021.")
    assert concept_links.cited(look, [by_name, by_number]) == "https://arxiv.org/abs/2110.14168"
    assert concept_links.cited(look, [by_name]) == concept_links.cited(look, [by_name, by_number, other, other]) == ""
    pages = {"https://arxiv.org/abs/2110.14168": ("Training Verifiers", "Models fail at math."),
             "https://huggingface.co/datasets/octocat/gsm8k": ("octocat/gsm8k", "")}

    def find(**concept):
        return concept_links.find({"type": "resource", "name": "GSM8K", **concept}, ["GSM8K"], look, [], get=_web(pages),
                                  records=lambda _c: {"datasets": ["octocat/gsm8k"]}, citing=[by_name, by_number])
    assert [x["label"] for x in find()] == ["Original paper", "Dataset"]
    assert find(resource="model") == []                      # a model's paper has its name in the title


@pytest.mark.parametrize("cite, refs, number", [
    ("MATH (Hendrycks et al., 2021b)", "Dan Hendrycks, A B. MMLU. arXiv:2009.03300, 2021a.\nDan Hendrycks, C D. MATH. arXiv:2103.03874, 2021b.", "2103.03874"),
    ("MATH (Hendrycks et al., 2021)", "Dan Hendrycks, A B. MMLU. arXiv:2009.03300, 2021.\nDan Hendrycks, C D. MATH. arXiv:2103.03874, 2021.", ""),
    ("MATH (Li et al., 2023)", "Li, A. Old. arXiv:2201.00001, 2022.\nLi, B. Right. arXiv:2305.00002, 2023.", "2305.00002"),
    ("MATH (Li et al., 2023)", "Li, A. In a venue, 2023.\nRoe, B. Other. arXiv:2305.00002, 2023.", ""),
    ("MATH (Li et al., 2023)", "Li, A. 2023. A title. arXiv:2305.00003.\nRoe, B. Other. arXiv:2305.00002, 2023.", "2305.00003"),
    ("MATH (Li et al., 2023)", "Roe, B., and\nLi, C. Other. arXiv:2305.00002, 2023.", ""),
    ("GSM8K and MATH [1, 2]", "[1] A. One. arXiv:2305.00001\n[2] B. Two. arXiv:2305.00002", ""),
    ("GSM8K and MATH (Li et al., 2023; Roe et al., 2023)", "Li, A. 2023. A title. arXiv:2305.00003.", ""),
    ("MATH [2]", "[1] A. One. arXiv:2305.00001\n[2] B. Two. In a venue.\n[3] C. Three. arXiv:2305.00003", "")])
def test_an_unclear_citation_gives_no_vote(cite, refs, number):
    got = concept_links.cited(concept_round.name_pattern(["MATH"]), [_citing(cite, refs)] * 2)
    assert got == (f"https://arxiv.org/abs/{number}" if number else "")


@pytest.mark.parametrize("name, title, ok", [("GPT", "GPT-4 Technical Report", False), ("Mixtral", "Mixtral of Experts", True),
                                             ("DeepSeek", "DeepSeek-R1: Incentivizing", False), ("CLIP", "An Image is Worth 16x16 Words", False)])
def test_the_paper_of_one_version_is_not_the_family_s(name, title, ok):
    assert concept_links._titled(concept_round.name_pattern([name]), title) is ok


def test_a_link_stays_without_a_paper_that_prints_it_and_a_refused_one_never_comes_back():
    url, code = "https://arxiv.org/abs/2110.14168", "https://github.com/octocat/gsm8k"
    pages = {url: ("Training Verifiers", "We introduce GSM8K, a dataset."), code: ("GitHub - octocat/gsm8k", "")}
    was = [{"label": "Original paper", "url": url, "note": ""}, {"label": "Code", "url": code, "note": ""}]
    assert [x["url"] for x in _find(pages, {}, papers=(), was=was)] == [url, code]
    pages[url] = ("Training Verifiers", "Models fail at math.")
    assert [x["url"] for x in _find(pages, {}, papers=(), was=was)] == [code]           # asked again, and refuted
    pages[url] = ("Training Verifiers", "We introduce GSM8K, a dataset.")
    look = concept_round.name_pattern(["GSM8K"])
    concept = {"type": "resource", "name": "GSM8K", "refused": ["https://arxiv.org/pdf/2110.14168v2", "https://github.com/Octocat/GSM8K/"]}
    cites = [_citing("On GSM8K (Cobbe et al., 2021).", COBBE)] * 2
    assert concept_links.find(concept, ["GSM8K"], look, [PAPER], own=["arxiv:2110.14168"], get=_web(pages), records=lambda _c: {"code": [code]},
                              was=was, citing=cites) == []
    assert concept_links.find(concept, ["GSM8K"], look, [PAPER], get=_web({}), records=lambda _c: {}, was=was) == []       # nor when offline
    led = concepts.Ledger()
    for slug, row in (("gsm8k", concept), ("gsm", {"type": "resource", "name": "GSM", "refused": ["https://x.org"]})):
        led.add_concept(slug, row)
        led.concepts[slug]["refused"] = row["refused"]
    before = concept_write.fingerprint(led, "gsm", {})
    led.merge("gsm8k", "gsm")
    assert len(led.concepts["gsm"]["refused"]) == 3 and concept_write.fingerprint(led, "gsm", {}) != before


def test_an_old_paper_out_of_reach_does_not_replace_a_proven_one():
    right = "https://arxiv.org/abs/2110.14168"
    was = [{"label": "Original paper", "url": "https://arxiv.org/abs/2010.00747", "note": "x"}]
    assert [x["url"] for x in _find({right: ("Training Verifiers", "We introduce GSM8K, a dataset.")}, {}, was=was)] == [right]


def test_a_kept_merge_turns_round_when_the_other_name_got_the_page(lab):
    for n in (1, 2):
        lab.digest(n, [_m("bench")], [BENCH])
    lab.digest(3, [_m("other")], [{**BENCH, "slug": "other", "name": "Other bench"}])
    path = lab.root / ".local/concepts/proposal.json"
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps({"ledger": "", "items": [{"do": "merge", "from": "bench", "into": "other", "why": "same"}]}))
    lab.answers += [NOTHING] * 4
    concept_round.recheck()
    assert [(x["from"], x["into"]) for x in _items(lab) if x["do"] == "merge"] == [("other", "bench")]


def test_a_model_built_from_a_concept_is_not_its_original_paper():
    about = "To this end, we present PubMedCLIP, a fine-tuned version of CLIP for the medical domain."
    p = concept_round.name_pattern(["CLIP"])
    assert not concept_links.introduces(p, {"title": "Does CLIP help?", "about": about}, True)
    assert concept_links.introduces(p, {"title": "T", "about": "We propose a new method for images and text called CLIP."}, True)


def test_the_report_of_one_version_is_not_where_a_family_comes_from():
    url = "https://arxiv.org/abs/2505.09388"
    names, pages = ["Qwen", "Qwen3-1.7B"], {url: ("Qwen3 Technical Report", "In this work, we present Qwen3, the latest version of the family.")}
    concept = {"type": "resource", "resource": "model", "name": "Qwen"}
    pattern = concept_round.name_pattern(names, versions=True)
    papers = [["We train Qwen3-1.7B (arXiv:2505.09388)."]]
    assert concept_links.find(concept, names, pattern, papers, get=_web(pages), records=lambda _c: {}) == []


def test_text_about_a_method_is_not_its_project_page_and_a_repository_must_carry_its_name():
    pages = {"https://example.com/grokking": ("Grokking grokking", ""), "https://github.com/octocat/align": ("octocat/align: grokking code", "")}
    papers = [["On grokking see https://example.com/grokking and https://github.com/octocat/align ."]]
    names = ["Grokking"]
    args = ({"type": "idea", "name": "Grokking"}, names, concept_round.name_pattern(names), papers)
    assert concept_links.find(*args, get=_web(pages), records=lambda _c: {}) == []
    got = concept_links.find(*args, get=_web(pages), records=lambda _c: {}, own_papers=papers)
    assert [x["label"] for x in got] == ["Project page"]


def test_a_wrong_original_paper_does_not_come_back_when_another_page_fails():
    was = [{"label": "Original paper", "url": "https://arxiv.org/abs/2010.00747", "note": "x"}]
    wrong = {"https://arxiv.org/abs/2010.00747": ("Contrastive Learning", "We learn from pairs of images and text.")}
    assert _find(wrong, {}, was=was) == []                  # it is asked again and refuted; the others cannot be reached


def test_recheck_believes_introduces_only_when_the_paper_says_so(lab):
    for n in (1, 2):
        lab.digest(n, [_m("bench")], [BENCH])
    led = concepts.load(concept_round.ROOT)
    r = lab.review(1)
    page = concept_round.texts_of(concept_round.reviews_of()[r])[0][0]
    quote = " ".join(page.split()[:8])
    rows = concept_round._mentions("bench", [r], {"same": [{"review": r, "says": "It.", "main": True, "kind": "introduces", "quote": quote}]},
                                   led, concept_round.reviews_of())
    assert rows[0]["role"] == "main" and rows[0]["kind"] == "uses"


def test_the_writer_sees_where_a_paper_may_print_an_item():
    pages = ["Intro.", "We test on Bench. Example: how many legs has a chair? Answer: 4."]
    got = concept_write.example_passages(concept_round.name_pattern(["Bench"]), pages)
    assert len(got) == 1 and "how many legs" in got[0] and got[0].startswith("[page 2")


def test_a_new_thing_for_a_known_one_does_not_introduce_the_known_one():
    clip, gsm = name_pattern(["CLIP"]), name_pattern(["GSM8K"])
    def says(p, text):
        return concept_links.introduces(p, {"title": "T", "about": text}, True)
    assert not says(clip, "We propose an adapter for the vision-language model called CLIP.")
    assert not says(clip, "We introduce a benchmark based on a dataset named CLIP.")
    assert says(gsm, "We introduce a set for grade school math called GSM8K, with answers.")


def test_a_repository_built_on_the_concept_is_not_its_code():
    page = {"title": "x", "about": "", "url": ""}
    def ok(name, repo):
        return concept_links._named_in(name_pattern([name]), [name], f"https://github.com/{repo}", page, "code", False)
    assert ok("CLIP", "openai/CLIP") and ok("CLIP", "mlfoundations/open_clip") and ok("SimCLR", "x/simclr-pytorch")
    assert not ok("BERT", "x/bert_score") and not ok("CLIP", "x/clip-adapter")
