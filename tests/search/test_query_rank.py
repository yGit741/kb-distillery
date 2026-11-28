"""Candidate ranking in `search.query`: a crude stem and rare-term weights (log2((N+1)/(df+1))). Pure text, no vault."""
from kb_distillery.search import query


def test_stem_cuts_common_suffixes_but_keeps_short_words():
    assert query.stem("filtering") == "filter"
    assert query.stem("lanes") == "lane"
    assert query.stem("detected") == "detect"
    assert query.stem("lens") == "lens"          # the cut would leave fewer than four letters
    assert query.stem("kalman") == "kalman"


def test_a_rare_term_weighs_more_than_a_common_one():
    texts = [("lane detection", "", "lane detection with cameras")] * 9 + [("kalman filter", "", "a kalman filter")]
    w = query.term_weights(["lane", "detection", "kalman"], texts)
    assert w["kalman"] > w["lane"] and w["kalman"] > w["detection"]
    assert w["lane"] == 0.5                      # found on every page: the floor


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


def test_without_weights_every_term_counts_once_and_the_stem_still_matches():
    score, hits = query.score_slug("kalman-filter", {}, ["filtering"], None, ("kalman filter", "", ""))
    assert score == 12 and hits == ["slug:filtering"]
