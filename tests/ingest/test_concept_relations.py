"""The relation step of a review kb: which pairs are judged, how the answers are weighed and what reaches the pages."""
import json

import pytest

from kb_distillery import llm
from kb_distillery.ingest import concept_pages, concept_relations, concept_round
from kb_distillery.vault import concepts
from tests.ingest.test_concept_round import _raw, lab  # noqa: F401  (lab is a fixture)
from tests.ingest.test_review_digest import _m, kb  # noqa: F401  (kb is a fixture)

BASE = {"slug": "base", "name": "Base method", "type": "idea", "definition": "A way to train.", "area": "agents"}
NEW = {"slug": "newer", "name": "Newer", "type": "idea", "definition": "Another way to train.", "area": "agents"}
SHOWS = "Newer is the Base method with one more step."
NONE = {"why": "They are separate.", "relation": "none", "from": "", "review": "", "quote": ""}


@pytest.fixture
def two(lab, monkeypatch):  # noqa: F811
    """Two ideas with a page that share two reviews; `two.replies` answers the calls in turn."""
    lab.digest(1, [_m("base", about=True), _m("newer", about=True)], [BASE, NEW])
    lab.digest(2, [_m("base"), _m("newer")])
    lab.texts.update({_raw(1): f"{SHOWS} And more.", _raw(2): "Newer is close to the Base method here."})
    lab.replies, lab.calls = [], []

    def run(reqs, backend=None, **_k):
        out = []
        for r in reqs:
            lab.calls.append(r.prompt)
            got = lab.replies.pop(0) if lab.replies else NONE
            out.append(got if isinstance(got, llm.Result) else llm.Result(id=r.id, text=got if isinstance(got, str) else json.dumps(got)))
            out[-1].id = r.id
        return out
    monkeypatch.setattr(llm, "run", run)
    return lab


def _yes(kb, first, relation="variant of", quote=SHOWS, n=1):  # noqa: F811
    return {"why": "Newer adds a step to the Base method.", "relation": relation, "from": first, "review": kb.review(n), "quote": quote}


def _state(kb):  # noqa: F811
    return json.loads((kb.root / ".local/concepts/relations.json").read_text())


def test_a_relation_needs_two_votes_and_goes_onto_both_pages(two):
    two.replies += [_yes(two, 2), _yes(two, 1)]                      # base|newer, then swapped
    assert concept_relations.relate() == 0 and len(two.calls) == 2
    newer, base = two.page("newer"), two.page("base")
    assert f"- **A variant of** [Base method](base.md) · Newer adds a step to the Base method. “{SHOWS}” (review #1, p. 1)" in newer
    assert "to: base\n    kind: variant-of" in newer and "- **Has the variant** [Newer](newer.md) · Newer adds" in base
    assert "variant-of" not in base
    pages = {p: two.page(p) for p in two.pages()}
    assert concept_relations.relate() == 0 and len(two.calls) == 2 and pages == {p: two.page(p) for p in two.pages()}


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
    two.replies += [_yes(two, 2), NONE, _yes(two, 2)]
    concept_relations.relate()
    assert len(two.calls) == 3 and _state(two)["base|newer"]["relation"]["from"] == "newer"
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
    two.replies += ["no idea", _yes(two, 2), _yes(two, 1)]
    assert concept_relations.relate() == 1
    assert concept_relations.relate() == 0 and "variant-of" in two.page("newer")


def test_a_quote_the_paper_does_not_hold_is_asked_for_once_more_and_no_quote_means_no_relation(two):
    wrong = "Newer is what we call the Base method today."
    two.replies += [_yes(two, 2, quote=wrong), _yes(two, 1, quote=wrong), {"review": two.review(1), "quote": SHOWS}]
    concept_relations.relate()
    assert _state(two)["base|newer"]["relation"]["quote"] == SHOWS and len(two.calls) == 3
    (two.root / ".local/concepts/relations.json").unlink()
    two.replies += [_yes(two, 2, quote=wrong), _yes(two, 1, quote=wrong), {"review": "", "quote": ""}]
    concept_relations.relate()
    assert _state(two)["base|newer"]["unproven"]["kind"] == "variant-of" and "Related" not in two.page("newer")


def test_judge_only_changes_no_page_and_the_next_run_records(two):
    before = {p: two.page(p) for p in two.pages()}
    two.replies += [_yes(two, 2), _yes(two, 1)]
    assert concept_relations.relate(judge_only=True) == 0 and before == {p: two.page(p) for p in two.pages()}
    assert concept_relations.relate() == 0 and len(two.calls) == 2 and "variant-of" in two.page("newer")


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
    assert led.links("a") == [{"to": "c", "kind": "uses"}] and led.links("c") == [{"to": "a", "kind": "variant-of"}]
    assert concepts.parse(led.dump()).concepts == led.concepts


def test_a_split_forgets_what_was_judged_of_both_meanings(two):
    two.replies += [_yes(two, 2), _yes(two, 1)]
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
