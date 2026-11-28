"""The protected-page rules and the meta/protect.json file (pure text, a temp folder)."""
import pytest

from kb_distillery.vault import protect as pv
from kb_distillery.vault import schema

PAGE = "---\ntype: idea\ntitle: {title}\n{extra}---\n\n# Alpha\n\n{body}\n"


def page(body="Some text.", title="Alpha", extra=""):
    return PAGE.format(title=title, extra=extra, body=body)


def test_the_file_round_trips_and_is_knowledge(tmp_path):
    root = str(tmp_path)
    assert pv.load(root) == {}
    pv.write(root, {"beta": "content", "alpha": "structure"})
    assert pv.read_text(root) == '{\n  "v": 1,\n  "pages": {\n    "alpha": "structure",\n    "beta": "content"\n  }\n}\n'
    assert pv.load(root) == {"alpha": "structure", "beta": "content"}
    pv.write(root, {})
    assert pv.read_text(root) is None
    assert pv.PROTECT_REL in schema.KNOWLEDGE_PATHS and pv.PROTECT_REL in schema.RESTORABLE_PATHS


@pytest.mark.parametrize("text", ["{", '{"v": 1}', '{"v": 1, "pages": {"a": "all"}}', '{"v": 1, "pages": {"../x": "content"}}'])
def test_a_damaged_file_is_a_conflict(text):
    with pytest.raises(pv.ProtectError) as e:
        pv.parse(text)
    assert e.value.status == 409


def test_violation_by_level():
    a = page()
    assert pv.violation(None, a, a + "x") is None                       # not protected
    assert pv.violation("structure", None, a) is None                   # a new page
    assert pv.violation("structure", a, a) is None                      # no change
    assert pv.violation("structure", a, None) == "the page is deleted"
    assert pv.violation("structure", a, page("More prose. Still one section.")) is None
    assert pv.violation("structure", a, page(title="Beta")) == "the page is renamed"
    assert pv.violation("structure", a, page(extra="redirect_to: beta\n")) == "the page is retired (redirect_to)"
    assert pv.violation("structure", a, page("Text.\n\n## New part\n\nMore.")) == "its headings change (a merge, a split or a restructure)"
    assert pv.violation("content", a, page("A typo fixed.")) == "the page is changed"


def test_headings_in_code_fences_do_not_count():
    a = page("```\n# not a heading\n```")
    assert pv.outline(a) == ["1 Alpha"]
    assert pv.violation("structure", a, page("```\n## still not one\n```")) is None


def test_lowered():
    assert pv.lowered({"a": "content", "b": "structure"}, {"a": "structure", "c": "content"}) == {
        "a": "its protection (content) is lowered to structure", "b": "its protection (structure) is removed"}
    assert pv.lowered({"a": "structure"}, {"a": "content"}) == {}


def test_hunk_needs_owner():
    edit = {"op": "edit_page", "before": "Some text.", "after": "Some better text."}
    assert pv.hunk_needs_owner("content", edit) is True
    assert pv.hunk_needs_owner(None, edit) is False
    assert pv.hunk_needs_owner("structure", edit) is False
    assert pv.hunk_needs_owner("structure", edit, restructure=True) is True
    assert pv.hunk_needs_owner("structure", {"op": "edit_page", "before": "x", "after": "## New\nx"}) is True
    assert pv.hunk_needs_owner("structure", {"op": "tombstone_page"}) is True
    assert pv.hunk_needs_owner("structure", {"op": "retarget_link"}) is False
