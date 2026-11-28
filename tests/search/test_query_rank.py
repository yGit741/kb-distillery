"""Candidate ranking in `search.query`: a crude stem and rare-term weights (log2((N+1)/(df+1))). Pure text, no vault."""
from kb_distillery.search import query


def test_stem_cuts_common_suffixes_but_keeps_short_words():
    assert query.stem("filtering") == "filter"
    assert query.stem("lanes") == "lane"
    assert query.stem("detected") == "detect"
    assert query.stem("lens") == "lens"          # the cut would leave fewer than four letters
    assert query.stem("kalman") == "kalman"
    assert query.stem("classes") == "class"
    # no cut that would turn a word into a prefix of unrelated ones
    for word in ("states", "series", "class", "status", "analysis"):
        assert query.stem(word) in (word, word[:-1]) and len(query.stem(word)) >= 5


def test_a_rare_term_weighs_more_than_a_common_one():
    texts = [("lane detection", "", "lane detection with cameras")] * 9 + [("kalman filter", "", "a kalman filter")]
    w = query.term_weights(["lane", "detection", "kalman"], texts)
    assert w["kalman"] > w["lane"] and w["kalman"] > w["detection"]
    assert w["lane"] == 0.5                      # on 9 pages of 10: below the floor, so the floor
    # one page of 9001: log2 would be about 12, the cap keeps a rare slug hit from drowning every other term
    assert query.term_weights(["kalman"], texts[:9] * 1000 + texts[9:])["kalman"] == query.MAX_WEIGHT


def test_a_weak_body_hit_is_still_a_candidate():
    # a common term (weight at the floor) found once in a body scores 0.5 before rounding: it must not round to 0
    texts = [("p", "", "lane")] * 10
    w = query.term_weights(["lane"], texts)
    score, hits = query.score_slug("p", {}, ["lane"], w, texts[0])
    assert hits == ["body:lane"] and score >= 1


def test_one_rare_term_outranks_two_common_ones():
    pages = {
        "lane-detection": ("lane detection", "", "lane detection with cameras"),
        "kalman-filter": ("kalman filter", "", "a kalman filter for tracking"),
        **{f"lane-note-{i}": (f"lane note {i}", "", "lane detection notes") for i in range(8)},
    }
    q = ["kalman", "lane", "detection"]
    weights = query.term_weights(q, list(pages.values()))
    kalman, _ = query.score_slug("kalman-filter", {}, q, weights, pages["kalman-filter"])
    lane, _ = query.score_slug("lane-detection", {}, q, weights, pages["lane-detection"])
    assert kalman > lane


def test_without_weights_every_term_matches_as_typed_and_counts_once():
    # the direct chat's retrieval calls score_slug without weights: its matching is as it was, no stem
    assert query.score_slug("kalman-filter", {}, ["filtering"], None, ("kalman filter", "", "")) == (0, [])
    assert query.score_slug("kalman-filter", {}, ["filter"], None, ("kalman filter", "", "")) == (12, ["slug:filter"])
