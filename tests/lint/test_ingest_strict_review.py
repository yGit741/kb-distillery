"""lint --ingest-strict: a reviewed paper in a review-profile kb needs no Key equations section."""
from kb_distillery.lint import lint

PAGE = "---\ntype: paper\nlayer: source\ndepth: full\nmaturity: digested\nreview: 7\n---\n\n# Ada #7 – T\n\n## 01 In short\n\nx\n"


def _run(monkeypatch, profile, fm_review=True):
    monkeypatch.setattr(lint, "errors", [])
    monkeypatch.setattr(lint, "warnings", [])
    monkeypatch.setattr(lint, "_review_profile", lambda: profile)
    fm = {"type": "paper", "layer": "source", "depth": "full", "maturity": "digested"}
    if fm_review:
        fm["review"] = 7
    lint.check_ingest_strict({"paper-t": ("wiki/paper-t.md", fm, PAGE)}, ["paper-t"])
    return [e for e in lint.errors if "Key equations" in e]


def test_review_page_in_review_kb_skips_equations(monkeypatch):
    assert _run(monkeypatch, True) == []


def test_equations_still_required_elsewhere(monkeypatch):
    assert _run(monkeypatch, False)                       # a kb without the profile
    assert _run(monkeypatch, True, fm_review=False)       # a paper page with no review number
