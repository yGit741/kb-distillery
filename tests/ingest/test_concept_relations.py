"""The relation step of a review kb: which pairs are judged, how the answers are weighed and what reaches the pages."""
import copy
import json

import pytest

from kb_distillery import llm
from kb_distillery.graph import relations
from kb_distillery.ingest import concept_pages, concept_relations, concept_round
from kb_distillery.vault import concepts
from tests.ingest.test_concept_round import _raw, lab  # noqa: F401  (lab is a fixture)
from tests.ingest.test_review_digest import _m, kb  # noqa: F401  (kb is a fixture)

BASE = {"slug": "base", "name": "Base method", "type": "idea", "definition": "A way to train.", "area": "agents"}
NEW = {"slug": "newer", "name": "Newer", "type": "idea", "definition": "Another way to train.", "area": "agents"}
SHOWS = "Newer is the Base method with one more step."
NONE = {"why": "They are separate.", "relation": "none", "from": "", "review": "", "quote": ""}
WEAK = {"missing": "that one is a version of the other", "proves": False}


@pytest.fixture
def two(lab, monkeypatch):  # noqa: F811
    """Two ideas with a page that share two reviews; `two.replies` answers the calls in turn, `two.verdicts` the
    checks of a quote (yes when it is empty)."""
    lab.digest(1, [_m("base", about=True), _m("newer", about=True)], [BASE, NEW])
    lab.digest(2, [_m("base"), _m("newer")])
    lab.texts.update({_raw(1): f"{SHOWS} And more.", _raw(2): "Newer is close to the Base method here."})
    lab.replies, lab.calls, lab.verdicts, lab.checks = [], [], [], []

    def run(reqs, backend=None, **_k):
        out = []
        for r in reqs:
            if "shows one quote as its proof" in r.prompt:
                lab.checks.append(r.prompt)
                got = lab.verdicts.pop(0) if lab.verdicts else {"missing": "", "proves": True}
            else:
                lab.calls.append(r.prompt)
                got = lab.replies.pop(0) if lab.replies else NONE
            out.append(got if isinstance(got, llm.Result) else llm.Result(id=r.id, text=got if isinstance(got, str) else json.dumps(got)))
            out[-1].id = r.id
        return out
    monkeypatch.setattr(llm, "run", run)
    return lab


def _yes(kb, first, relation="variant of", quote=SHOWS, n=1):  # noqa: F811
    return {"why": "Newer adds a step to the Base method.", "relation": relation, "from": first, "review": kb.review(n), "quote": quote}


def _quote(kb, quote=SHOWS):  # noqa: F811
    return {"line": "Newer adds a step to the Base method.", "review": kb.review(1) if quote else "", "quote": quote}


def _state(kb):  # noqa: F811
    return json.loads((kb.root / ".local/concepts/relations.json").read_text())


def test_a_relation_needs_two_votes_and_goes_onto_both_pages(two):
    two.replies += [_yes(two, 2), _yes(two, 1), _quote(two)]         # base|newer, then swapped, then the quote
    assert concept_relations.relate() == 0 and len(two.calls) == 3
    newer, base = two.page("newer"), two.page("base")
    assert f"- **A variant of** [Base method](base.md) · Newer adds a step to the Base method. “{SHOWS}” (review #1, p. 1)" in newer
    assert "to: base\n    kind: variant-of" in newer and "- **Has the variant** [Newer](newer.md) · Newer adds" in base
    assert "variant-of" not in base
    pages = {p: two.page(p) for p in two.pages()}
    assert concept_relations.relate() == 0 and len(two.calls) == 3 and pages == {p: two.page(p) for p in two.pages()}


def test_none_is_remembered_until_a_definition_changes(two):
    two.replies += [NONE]
    concept_relations.relate()
    concept_relations.relate()
    assert len(two.calls) == 1 and _state(two)["base|newer"]["relation"] is None and "Related" not in two.page("base")
    led = two.ledger()
    led.concepts["base"]["definition"] = "Something else."
    (two.root / concepts.LEDGER_REL).write_text(led.dump())
    concept_relations.relate()
    assert len(two.calls) == 2


def test_a_third_vote_settles_two_that_differ_and_three_that_differ_count_as_none(two):
    two.replies += [_yes(two, 2), NONE, _yes(two, 2), _quote(two)]
    concept_relations.relate()
    assert len(two.calls) == 4 and _state(two)["base|newer"]["relation"]["from"] == "newer"
    (two.root / ".local/concepts/relations.json").unlink()
    two.replies += [_yes(two, 2, "uses"), NONE, _yes(two, 2)]        # stated now, so a none would be asked twice anyway
    concept_relations.relate()
    assert _state(two)["base|newer"]["unsure"] and "Related" not in two.page("newer") and "variant-of" not in two.page("newer")


def test_a_reply_that_corrects_itself_counts_with_its_last_answer(two):
    two.replies += [json.dumps(_yes(two, 2)) + "\n\nWait, no.\n\n" + json.dumps(NONE)]
    concept_relations.relate()
    assert _state(two)["base|newer"]["relation"] is None


def test_a_failed_or_unreadable_call_leaves_the_pair_open(two):
    two.replies += [llm.Result(id="", error="limit reached")]
    assert concept_relations.relate() == 1 and _state(two) == {}
    two.replies += ["no idea", _yes(two, 2), _yes(two, 1), llm.Result(id="", error="limit reached"), _yes(two, 2), _yes(two, 1), _quote(two)]
    assert concept_relations.relate() == 1 and concept_relations.relate() == 1 and _state(two) == {}
    assert concept_relations.relate() == 0 and "variant-of" in two.page("newer")


def test_a_quote_the_paper_does_not_hold_is_asked_for_once_more_and_no_quote_means_no_relation(two):
    wrong = "Newer is what we call the Base method today."
    two.replies += [_yes(two, 2, quote=wrong), _yes(two, 1, quote=wrong), _quote(two, wrong), _quote(two)]
    concept_relations.relate()
    assert _state(two)["base|newer"]["relation"]["quote"] == SHOWS and len(two.calls) == 4
    (two.root / ".local/concepts/relations.json").unlink()
    two.replies += [_yes(two, 2, quote=wrong), _yes(two, 1, quote=wrong), _quote(two, "")]
    concept_relations.relate()
    assert _state(two)["base|newer"]["unproven"]["kind"] == "variant-of" and "Related" not in two.page("newer")


def test_a_quote_that_does_not_prove_it_is_looked_for_again(two):
    better = "Newer is close to the Base method here."
    two.replies += [_yes(two, 2), _yes(two, 1), _quote(two), {**_quote(two, better), "review": two.review(2)}]
    two.verdicts += [WEAK]
    concept_relations.relate()
    row = _state(two)["base|newer"]
    assert row["relation"]["quote"] == better and row["proved"] and len(two.checks) == 2 and "review" not in two.checks[0].split("Claim:")[1]
    assert WEAK["missing"] in two.calls[-1] and SHOWS in two.calls[-1].split("Answer once")[1]


def test_no_quote_that_proves_it_means_no_relation(two):
    two.replies += [_yes(two, 2), _yes(two, 1), *[_quote(two)] * 3]
    two.verdicts += [WEAK]                                           # the same quote again is not judged again: the next verdict is a yes
    assert concept_relations.relate() == 0
    row = _state(two)["base|newer"]
    assert row["relation"] is None and row["unproven"]["kind"] == "variant-of" and "Related" not in two.page("newer")
    assert concept_relations.relate() == 0 and len(two.calls) == 5 and len(two.checks) == 1


def test_a_check_that_fails_leaves_the_pair_open(two):
    two.replies += [_yes(two, 2), _yes(two, 1), _quote(two)]
    two.verdicts += [llm.Result(id="", error="limit reached")]
    assert concept_relations.relate() == 1 and _state(two) == {}


def _unchecked(two):
    """The answers as they were kept before quotes were checked."""
    path, state = two.root / ".local/concepts/relations.json", _state(two)
    for row in state.values():
        row.pop("proved")
    path.write_text(json.dumps(state))


def test_quotes_recorded_before_the_check_are_checked_once(two):
    two.replies += [_yes(two, 2), _yes(two, 1), _quote(two)]
    concept_relations.relate()
    _unchecked(two)
    page = two.page("newer")
    assert concept_relations.relate() == 0 and len(two.calls) == 3 and len(two.checks) == 2 and two.page("newer") == page
    assert concept_relations.relate() == 0 and len(two.checks) == 2
    _unchecked(two)
    two.verdicts += [llm.Result(id="", error="limit reached")]
    assert concept_relations.relate() == 1 and "variant-of" in two.page("newer") and "proved" not in _state(two)["base|newer"]
    two.verdicts += [WEAK]
    two.replies += [_quote(two, "")]
    assert concept_relations.relate() == 0 and "Related" not in two.page("newer") and len(two.calls) == 4


def test_an_old_weak_quote_gives_way_to_a_better_one(two):
    better = "Newer is close to the Base method here."
    two.replies += [_yes(two, 2), _yes(two, 1), _quote(two)]
    concept_relations.relate()
    _unchecked(two)
    two.verdicts += [WEAK]
    two.replies += [_quote(two), {**_quote(two, better), "review": two.review(2)}]
    assert concept_relations.relate() == 0 and better in two.page("newer") and SHOWS not in two.page("newer")
    assert SHOWS not in two.calls[-1].split("Quotes proposed so far:")[1].split("A good quote")[0] and len(two.checks) == 3


def test_the_limit_covers_old_quotes_and_new_pairs(two):
    third = {"slug": "third", "name": "Third", "type": "idea", "definition": "A third thing.", "area": "agents"}
    two.digest(3, [_m("third", about=True), _m("base")], [third])
    two.digest(4, [_m("third"), _m("base")])
    two.replies += [_yes(two, 2), _yes(two, 1), _quote(two)]
    concept_relations.relate(limit=1)
    _unchecked(two)
    concept_relations.relate(limit=1)
    assert list(_state(two)) == ["base|newer"] and len(two.checks) == 2 and len(two.calls) == 3
    concept_relations.relate(limit=1)
    assert len(_state(two)) == 2


def test_a_relation_without_a_quote_from_before_the_check_is_looked_for_again(two):
    two.replies += [_yes(two, 2, quote=""), _yes(two, 1, quote=""), _quote(two, "")]
    concept_relations.relate()
    _unchecked(two)
    two.replies += [_quote(two)]
    assert concept_relations.relate() == 0 and "variant-of" in two.page("newer") and len(two.calls) == 4


def test_judge_only_changes_no_page_and_the_next_run_records(two):
    before = {p: two.page(p) for p in two.pages()}
    two.replies += [_yes(two, 2), _yes(two, 1), _quote(two)]
    assert concept_relations.relate(judge_only=True) == 0 and before == {p: two.page(p) for p in two.pages()}
    assert concept_relations.relate() == 0 and len(two.calls) == 3 and "variant-of" in two.page("newer")


def test_a_wrong_variant_of_a_digest_is_asked_twice_and_goes(two):
    led = two.ledger()
    led.concepts["newer"]["variant_of"] = "base"
    (two.root / concepts.LEDGER_REL).write_text(led.dump())
    path = two.root / "wiki" / "newer.md"
    path.write_text(path.read_text().replace("\n---\n", "\nrelations:\n  - to: base\n    kind: variant-of\n---\n", 1)
                    + "\n## Variants\n\n- A variant of [Base method](base.md)\n")
    two.replies += [NONE, NONE]
    concept_relations.relate()
    assert len(two.calls) == 2 and "variant" not in two.page("newer").lower() and "variant_of" not in two.ledger().concepts["newer"]


def test_only_a_question_is_answered():
    types = {"a": "idea", "b": "idea", "q": "question"}
    vote = lambda x, y, relation, first: concept_relations._vote(x, y, json.dumps({"relation": relation, "from": first}), types)[:3]  # noqa: E731
    assert vote("a", "q", "helps answer", 1) == ("addresses", "a", "q")
    assert vote("a", "q", "uses", 1)[0] == vote("a", "b", "helps answer", 1)[0] == vote("a", "q", "helps answer", 2)[0] == "none"


def _ledger(**rows):
    return concepts.Ledger({s: {"type": t, "name": n, "definition": d} for s, (t, n, d) in rows.items()})


def test_the_pairs():
    led = _ledger(a=("idea", "Alpha loss", "x"), b=("idea", "Beta net", "It needs the Alpha loss."), q=("question", "Why gamma?", "g"),
                  r=("resource", "Rho", "x"), z=("idea", "Zeta", "y"), w=("idea", "Waiting", "The Alpha loss."))
    led.concepts["r"]["variant_of"] = "a"
    for c in "qzra":
        led.add_mention(c, "p1", {"role": "main"})
    led.add_mention("b", "p1", {"role": "passing"})
    got = concept_relations.pairs(led, {s: s for s in "abqrz"})      # w has no page; a and z share one review only
    assert {p: w for p, w in got.items() if w != "close"} == {("a", "r"): "stated", ("a", "b"): "named", ("a", "q"): "shared", ("z", "q"): "shared"}


def test_variants_in_a_circle_are_found(two):
    rel = lambda x, y: {"from": x, "to": y, "kind": "variant-of", "why": "W.", "review": two.review(1), "quote": SHOWS, "page": 1}  # noqa: E731
    led = two.ledger()
    led.judge("base", "newer", rel("base", "newer"))
    assert concept_relations.loops(led, "newer", "base") and not concept_relations.loops(led, "base", "newer")


def test_merge_moves_judged_relations_and_drops_one_to_itself():
    led = _ledger(a=("idea", "A", ""), b=("idea", "B", ""), c=("idea", "C", ""))
    led.judge("a", "b", {"from": "a", "to": "b", "kind": "uses"})
    led.judge("a", "c", {"from": "a", "to": "c", "kind": "uses"})
    led.judge("b", "c", {"from": "c", "to": "b", "kind": "variant-of"})
    led.merge("b", "a")
    assert led.concepts["a"]["merged"] == 1                          # what was judged of `a` is judged again
    assert led.links("a") == [{"to": "c", "kind": "uses"}] and led.links("c") == [{"to": "a", "kind": "variant-of"}]
    assert concepts.parse(led.dump()).concepts == led.concepts


def test_a_split_forgets_what_was_judged_of_both_meanings(two):
    two.replies += [_yes(two, 2), _yes(two, 1), _quote(two)]
    concept_relations.relate()
    r = [two.review(n) for n in (1, 2)]
    (two.root / ".local/concepts/proposal.json").write_text(json.dumps({"ledger": concepts.digest(str(two.root)), "items": [
        {"id": "s1", "do": "split", "concept": "newer", "why": "Two.", "meanings": [
            {"name": "Newer", "definition": "One.", "reviews": [r[0]]}, {"name": "Newest", "definition": "Two.", "reviews": [r[1]]}]}]}))
    assert concept_round.apply(accept="s1") == 0
    assert "Related" not in two.page("base") and "variant-of" not in two.page("newer")


def test_a_line_added_by_hand_stays_beside_the_judged_ones():
    led = _ledger(a=("idea", "A", ""), b=("idea", "B", ""))
    before = concepts.parse(led.dump())
    led.judge("a", "b", {"from": "a", "to": "b", "kind": "uses", "why": "W."})
    titles = {"a": "A", "b": "B", "c": "C"}
    page = "---\ntype: idea\n---\n\n# A\n\nD.\n\n## Related concepts\n\n- [C](c.md) · my own\n"
    once = concept_pages.concept_page("a", led, titles, {"uses"}, existing=page, before=before)
    assert "- **Uses** [B](b.md) · W.\n- [C](c.md) · my own" in once
    assert concept_pages.concept_page("a", led, titles, {"uses"}, existing=once, before=led) == once
    gone = concept_pages.concept_page("a", before, titles, {"uses"}, existing=once, before=led)
    assert "b.md" not in gone and "kind: uses" not in gone and "my own" in gone


def test_a_quote_cut_inside_a_word_or_without_the_concept_does_not_count(two):
    two.texts[_raw(2)] = "Newer is the Base method with one more step. They share a method for training models."
    led = two.ledger()
    led.mentions[("newer", two.review(2))].pop("about", None)
    lib = concept_relations.Library(led, concept_round.reviews_of(str(two.root)))
    ok = lambda quote: lib.checked("newer", {"review": two.review(2), "quote": quote})  # noqa: E731
    assert ok(SHOWS)["page"] == 1 and not ok(SHOWS[:-3]) and not ok("They share a method for training models")


def test_a_short_name_is_not_an_ordinary_word():
    led = _ledger(a=("idea", "Quality measure", "It gives each image a score, and scores add up."), s=("idea", "SCoRe", "Trains a model to fix its answers."),
                  b=("idea", "Second try", "Like SCoRe, but offline."))
    got = concept_relations.pairs(led, {"a": "", "s": "", "b": ""})
    assert got.get(("b", "s")) == "named" and got.get(("a", "s")) != "named"
    gan = {"name": "GAN"}
    assert concept_relations.named("gan", gan, concept_relations.pattern_of("gan", gan), "All GANs and the GAN.")


def test_what_was_judged_is_recorded_though_the_last_pair_failed(two, monkeypatch):
    third = {"slug": "third", "name": "Third", "type": "idea", "definition": "A third thing.", "area": "agents"}
    two.digest(3, [_m("third", about=True), _m("base")], [third])
    two.digest(4, [_m("third"), _m("base")])
    monkeypatch.setattr(concept_relations, "PART", 1)
    two.replies += [_yes(two, 2), _yes(two, 1), _quote(two), "no idea"]
    assert concept_relations.relate() == 1 and "variant-of" in two.page("newer") and list(_state(two)) == ["base|newer"]


def test_a_renamed_review_stays_behind_its_quote():
    led = _ledger(a=("idea", "A", ""), b=("idea", "B", ""))
    led.judge("a", "b", {"from": "a", "to": "b", "kind": "uses", "review": "paper-old", "quote": "Q", "page": 1})
    led.rename_review("paper-old", "paper-new")
    assert led.links("a")[0]["review"] == "paper-new"


def test_a_kind_declared_later_reaches_the_pages(two, monkeypatch):
    two.replies += [_yes(two, 2, "uses"), _yes(two, 1, "uses"), _quote(two)]
    monkeypatch.setattr(concept_relations.review, "edge_kinds", lambda: {"introduces"})
    concept_relations.relate()
    assert "**Uses** [Base method]" in two.page("newer") and "to: base" not in two.page("newer")
    monkeypatch.setattr(concept_relations.review, "edge_kinds", lambda: {"introduces", "uses"})
    concept_relations.relate()
    assert "to: base\n    kind: uses" in two.page("newer")


def test_the_passages_that_fit_the_claim_come_first(two):
    filler = "Newer was run on a table of numbers here. " + "Other words fill this page. " * 60
    two.texts[_raw(2)] = filler * 9 + "Newer halves the cost of attention. " + filler * 9
    led = two.ledger()
    led.concepts["q-cost"] = {"name": "How can attention cost less?", "type": "question", "definition": "The cost of attention grows fast."}
    lib = concept_relations.Library(led, concept_round.reviews_of(str(two.root)))
    got = lib.telling("newer", "q-cost", ["Newer makes it cheaper."])
    assert "halves the cost of attention" in got[0] and sum(two.review(2) in g for g in got) <= 3
    asked = lib.quote_prompt({"kind": "addresses", "from": "newer", "to": "q-cost"}, ["W."], [])
    assert "halves the cost of attention" in asked


def _general(kb, tmp_path, *rows, dry_run=False):  # noqa: F811
    path = tmp_path / "general.json"
    path.write_text(json.dumps([{"from": "newer", "to": "base", "kind": "variant-of", "why": "Newer is a Base method."}, *rows]))
    return concept_relations.add_general(str(path), dry_run)


def test_general_knowledge_is_marked_on_both_pages_and_in_the_graph(two, tmp_path):
    before = two.page("newer")
    assert _general(two, tmp_path) == 0 and not two.calls and not two.checks
    newer = two.page("newer")
    assert "- **A variant of** [Base method](base.md) · Newer is a Base method (general knowledge).\n" in newer
    assert "- **Has the variant** [Newer](newer.md) · Newer is a Base method (general knowledge).\n" in two.page("base")
    assert relations.parse_relations(newer) == [*relations.parse_relations(before), {"to": "base", "kind": "variant-of", "note": "general knowledge"}]
    assert two.ledger().links("newer") == [{"to": "base", "kind": "variant-of", "why": "Newer is a Base method.", "general": True}]


def test_a_run_keeps_general_knowledge_until_a_quote_is_found(two, tmp_path):
    _general(two, tmp_path)
    marked = {p: two.page(p) for p in two.pages()}
    two.replies += [NONE, NONE]
    assert concept_relations.relate() == 0 and len(two.calls) == 2 and marked == {p: two.page(p) for p in two.pages()}
    (two.root / ".local/concepts/relations.json").unlink()
    two.replies += [_yes(two, 2, quote=""), _yes(two, 1, quote=""), _quote(two, "")]
    assert concept_relations.relate() == 0 and marked == {p: two.page(p) for p in two.pages()}
    (two.root / ".local/concepts/relations.json").unlink()
    two.replies += [_yes(two, 2), _yes(two, 1), _quote(two)]
    assert concept_relations.relate() == 0
    newer = two.page("newer")
    assert SHOWS in newer and "general knowledge" not in newer + two.page("base") and newer.count("to: base") == 1


def test_general_knowledge_is_added_whole_or_not_at_all(two, tmp_path, capsys):
    before = {p: two.page(p) for p in two.pages()}
    for bad in ({"from": "newer", "to": "gone", "kind": "uses", "why": "W."}, {"from": "base", "to": "newer", "kind": "uses", "why": "W."},
                {"from": "newer", "to": "base", "kind": "likes", "why": "W."}, "newer uses base"):
        assert _general(two, tmp_path, bad) == 1 and "2. " in capsys.readouterr().err
    assert before == {p: two.page(p) for p in two.pages()} and not two.ledger().links("newer")


def test_a_proven_relation_the_other_way_round_beats_general_knowledge(two, tmp_path):
    _general(two, tmp_path)
    two.replies += [_yes(two, 1), _yes(two, 2), _quote(two, "Newer is the Base method with one more step.")]
    assert concept_relations.relate() == 0
    led = two.ledger()
    assert [r["to"] for r in led.links("base")] == ["newer"] and not led.links("newer")


def test_a_dry_run_of_general_knowledge_writes_nothing(two, tmp_path, capsys):
    before = {p: two.page(p) for p in two.pages()}
    assert _general(two, tmp_path, dry_run=True) == 0 and "nothing was written" in capsys.readouterr().out
    assert before == {p: two.page(p) for p in two.pages()} and not two.ledger().links("newer")


def test_general_knowledge_never_pushes_out_a_proven_relation(two, monkeypatch):
    """Two proven variants and one of general knowledge that would close the circle: the last one is left out."""
    general = {"kind": "variant-of", "why": "W.", "general": True}
    led = two.ledger()
    led.add_concept("third", {"type": "idea", "name": "Third"})
    led.judge("base", "newer", {"from": "base", "to": "newer", **general})
    monkeypatch.setattr(concept_relations.ledger_mod, "load", lambda _root: copy.deepcopy(led))
    monkeypatch.setattr(concept_relations.concept_round, "wiki_titles", lambda: {s: s for s in led.concepts})
    saved = []
    monkeypatch.setattr(concept_relations, "_save", lambda new, _before, _titles, refused: saved.append((new, refused)) or 0)

    def row(a, b):
        return {"mark": [concept_relations.mark(led.concepts[s]) for s in sorted((a, b))],
                "relation": {"from": a, "to": b, "kind": "variant-of", "why": "W.", "review": "r", "quote": "q"}}
    assert concept_relations.record({"newer|third": row("newer", "third"), "base|third": row("third", "base")}) == 0
    new, refused = saved[0]
    assert refused == ["base -> newer"] and new.links("newer") and new.links("third") and not new.links("base")
