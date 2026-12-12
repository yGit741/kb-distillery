"""lint --ingest-strict: a reviewed paper in a review-profile kb needs no Key equations section."""
from kb_distillery.lint import lint

PAGE = "---\ntype: paper\nlayer: source\ndepth: full\nmaturity: digested\nreview: 7\n---\n\n# Ada #7 – T\n\n## 01 In short\n\nx\n"


PLAIN = "---\ntype: paper\n---\n\n# T\n\n## Problem\n\nx\n"


def _run(monkeypatch, profile, fm_review=True, text=None):
    monkeypatch.setattr(lint, "errors", [])
    monkeypatch.setattr(lint, "warnings", [])
    monkeypatch.setattr(lint, "_review_profile", lambda: profile)
    fm = {"type": "paper", "layer": "source", "depth": "full", "maturity": "digested"}
    if fm_review:
        fm["review"] = 7
    body = text if text is not None else (PAGE if fm_review else PLAIN)
    lint.check_ingest_strict({"paper-t": ("wiki/paper-t.md", fm, body)}, ["paper-t"])
    return [e for e in lint.errors if "Key equations" in e]


def test_review_page_in_review_kb_skips_equations(monkeypatch):
    assert _run(monkeypatch, True) == []


def test_equations_still_required_elsewhere(monkeypatch):
    assert _run(monkeypatch, False)                       # a kb without the profile
    assert _run(monkeypatch, True, fm_review=False)       # a paper page in the old layout


def test_unnumbered_review_page_also_skips(monkeypatch):
    assert _run(monkeypatch, True, fm_review=False, text=PAGE) == []


def test_review_profile_reads_the_kb_toml(monkeypatch, tmp_path):
    from kb_distillery.config import kb as kbconfig
    (tmp_path / "kb.toml").write_text('[kb]\nid = "t"\nname = "T"\nschema_version = "1.5"\n\n[digest]\nprofile = "review"\n')
    monkeypatch.setenv("KB_ROOT", str(tmp_path))
    monkeypatch.setattr(kbconfig, "_current", False)
    assert lint._review_profile() is True
    (tmp_path / "kb.toml").write_text('[kb]\nid = "t"\nname = "T"\nschema_version = "1.5"\n')
    monkeypatch.setattr(kbconfig, "_current", False)
    assert lint._review_profile() is False
