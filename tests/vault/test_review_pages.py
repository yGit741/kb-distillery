"""What reads a page's point: a review-profile page has it in its opening paragraph, every other page in its sections."""
import pytest

from kb_distillery.lint import lint
from kb_distillery.vault import concepts, graph, kbtypes, summary

NEW = """---
type: resource
layer: concept
---

# CLIP

{lead}

Also called: CLIP model.

## Main references

- [One](paper-one.md) · **Uses** · It scores images. “we use it to score” (p. 2)
"""
LEAD = "CLIP (Contrastive Language-Image Pre-training) is a model that embeds images and texts together."
OLD = """---
type: paper
---

# A paper

Some text before the first section.

**Problem:** It is slow.
**Main result:** It is fast now.

## Key claims

- It is twice as fast.
"""


@pytest.fixture(autouse=True)
def _review_kb(monkeypatch):
    monkeypatch.setattr(concepts, "review_kb", lambda: True)


def test_the_opening_of_a_review_page_is_its_point():
    page = NEW.format(lead=LEAD)
    assert summary.opening(page) == LEAD
    assert graph.claim_text("clip", {"type": "resource"}, page) == LEAD


def test_a_page_of_another_kb_reads_as_before():
    assert summary.opening(OLD) == ""
    assert graph.claim_text("paper-a", {"type": "paper"}, OLD) == "**Problem:** It is slow. **Main result:** It is fast now."
    assert summary.summary_hash(OLD) == summary.summary_hash(OLD.replace("Some text before", "Other text before"))


def test_the_same_headings_mean_nothing_in_a_kb_without_the_profile(monkeypatch):
    monkeypatch.setattr(concepts, "review_kb", lambda: False)
    assert summary.opening(NEW.format(lead=LEAD)) == ""


def test_a_new_reference_does_not_make_a_summary_stale_but_a_new_opening_does():
    page = NEW.format(lead=LEAD)
    assert summary.summary_hash(page + "- [Two](paper-two.md)\n") == summary.summary_hash(page)
    assert summary.summary_hash(page.replace("together", "apart")) != summary.summary_hash(page)


@pytest.mark.parametrize("lead, warned", [(LEAD, False), ("CLIP is a model that embeds images.", True)])
def test_lint_warns_about_an_acronym_the_first_sentence_leaves_open(monkeypatch, lead, warned):
    said = []
    monkeypatch.setattr(lint, "warn", lambda rel, msg: said.append(msg))
    lint.check_acronyms("wiki/clip.md", {"type": "resource"}, NEW.format(lead=lead))
    assert any("CLIP" in m for m in said) == warned


def test_a_kb_renames_a_type_of_its_kit():
    assert kbtypes.build({"labels": {"paper": "Review"}}).type_label["paper"] == "Review"
    assert kbtypes.build({}).type_label["paper"] == "Paper"
    with pytest.raises(kbtypes.TypesError):
        kbtypes.build({"labels": {"no-such-type": "X"}})
