"""`ops protect set|list` as knowledge steps, and the protected-page guard every step passes, on a temp kb repo."""
import json
import os
import re
from unittest import mock

import pytest

from kb_distillery.ops import core
from kb_distillery.ops import protect as ops_protect
from kb_distillery.ops.__main__ import main as ops_main
from kb_distillery.vault import protect as pv
from kb_distillery.vault.protect import ProtectError
from tests.ops.test_favorite import kb, write_page  # noqa: F401 - the shared temp kb fixture
from tests.ops.test_view import commits, git, head_files

SUBJECT = re.compile(r"^kb\(refine\): (?P<summary>.+) \(kb-\d+\.\d+\.\d+\)$")


def page_path(root, slug):
    return os.path.join(root, "wiki", slug + ".md")


def append(root, slug, text):
    with open(page_path(root, slug), "a", encoding="utf-8") as f:
        f.write(text)


def session(root, edit, **commit_kw):
    core.begin("refine", "edit", "x", root=root)
    edit()
    return core.commit(root=root, **commit_kw)


def test_set_and_list_are_one_step_each(kb):  # noqa: F811
    n = commits(kb)
    out = ops_protect.set_level("beta", "structure", root=kb)
    assert out["ok"] and out["level"] == "structure" and out["version"].startswith("kb-")
    assert commits(kb) == n + 1 and head_files(kb) == {"meta/protect.json", "wiki/log.md"}
    assert SUBJECT.match(git(kb, "log", "-1", "--format=%s"))["summary"] == "protect beta: structure"
    assert json.loads(open(os.path.join(kb, pv.PROTECT_REL)).read()) == {"v": 1, "pages": {"beta": "structure"}}
    assert "KB-Protect-Approved" not in git(kb, "log", "-1", "--format=%B")     # raising a level is free

    ops_protect.set_level("alpha", "content", root=kb)
    assert ops_protect.list_levels(root=kb) == {"alpha": "content", "beta": "structure"}
    ops_protect.set_level("alpha", "none", root=kb)
    # lowering is the owner's own switch: it carries its approval on record
    assert "KB-Protect-Approved: alpha" in git(kb, "log", "-1", "--format=%B")
    assert ops_protect.list_levels(root=kb) == {"beta": "structure"} and commits(kb) == n + 3


def test_noops_and_errors_make_no_step(kb):  # noqa: F811
    ops_protect.set_level("alpha", "structure", root=kb)
    n = commits(kb)
    again = ops_protect.set_level("alpha", "structure", root=kb)
    assert again["ok"] is False and again["reason"] == "already"
    assert ops_protect.set_level("gamma", "none", root=kb)["reason"] == "already"
    with pytest.raises(ProtectError) as e:
        ops_protect.set_level("nope", "content", root=kb)
    assert e.value.status == 404
    with pytest.raises(ProtectError) as e:
        ops_protect.set_level("alpha", "everything", root=kb)
    assert e.value.status == 400
    assert commits(kb) == n


def test_structure_allows_prose_but_not_a_restructure(kb):  # noqa: F811
    ops_protect.set_level("beta", "structure", root=kb)
    n = commits(kb)
    session(kb, lambda: append(kb, "beta", "One more sentence of prose.\n"))
    assert commits(kb) == n + 1                          # prose under the same headings stays free

    core.begin("refine", "edit", "x", root=kb)
    append(kb, "beta", "\n## A new section\n\nText.\n")
    with pytest.raises(core.OpsError, match="beta is protected and its headings change"):
        core.commit(root=kb)
    assert commits(kb) == n + 1
    core.commit(root=kb, confirm_protected=True)         # the owner agreed: the same session, now approved
    assert commits(kb) == n + 2
    assert "KB-Protect-Approved: beta" in git(kb, "log", "-1", "--format=%B")


def test_content_protects_every_change(kb):  # noqa: F811
    ops_protect.set_level("alpha", "content", root=kb)
    core.begin("refine", "edit", "x", root=kb)
    append(kb, "alpha", "A typo fix.\n")
    with pytest.raises(core.OpsError, match="alpha is protected and the page is changed"):
        core.commit(root=kb)
    core.abort(root=kb)


def test_unprotected_pages_need_nothing(kb):  # noqa: F811
    ops_protect.set_level("alpha", "content", root=kb)
    n = commits(kb)
    session(kb, lambda: append(kb, "gamma", "\n## New\n\nFree.\n"))
    assert commits(kb) == n + 1


def test_a_confirmed_delete_drops_the_mark_and_a_rename_moves_it(kb):  # noqa: F811
    ops_protect.set_level("beta", "structure", root=kb)
    ops_protect.set_level("gamma", "content", root=kb)
    core.begin("refine", "delete", "x", root=kb)
    os.remove(page_path(kb, "beta"))
    with pytest.raises(core.OpsError, match="beta is protected and the page is deleted"):
        core.commit(root=kb)
    core.commit(root=kb, confirm_protected=True)
    assert ops_protect.list_levels(root=kb) == {"gamma": "content"}
    assert "meta/protect.json" in head_files(kb)

    session(kb, lambda: os.rename(page_path(kb, "gamma"), page_path(kb, "gamma-renamed")), confirm_protected=True)
    assert ops_protect.list_levels(root=kb) == {"gamma-renamed": "content"}


def test_a_step_cannot_lift_its_own_protection(kb):  # noqa: F811
    ops_protect.set_level("alpha", "content", root=kb)
    n = commits(kb)

    def lift():
        pv.write(kb, {})                                 # the file edited by hand, inside a session
        append(kb, "alpha", "Changed while unprotected.\n")

    core.begin("refine", "edit", "x", root=kb)
    lift()
    with pytest.raises(core.OpsError, match="alpha is protected"):
        core.commit(root=kb)
    assert commits(kb) == n
    core.abort(root=kb)


def test_raising_a_level_by_hand_is_free(kb):  # noqa: F811
    ops_protect.set_level("alpha", "structure", root=kb)
    n = commits(kb)
    session(kb, lambda: pv.write(kb, {"alpha": "content", "beta": "structure"}))
    assert commits(kb) == n + 1 and ops_protect.list_levels(root=kb) == {"alpha": "content", "beta": "structure"}


def test_cli_set_list(kb, capsys):  # noqa: F811
    with mock.patch.object(core, "ROOT", kb):
        assert ops_main(["protect", "set", "gamma", "structure", "--no-push"]) == 0
        assert ops_main(["protect", "list"]) == 0
        assert capsys.readouterr().out.strip().splitlines()[-1] == "gamma  structure"
        assert ops_main(["protect", "set", "nope", "content", "--no-push"]) == 1
        os.remove(page_path(kb, "gamma"))
        assert ops_main(["record", "refine", "gamma", "drop", "wiki/gamma.md", "--no-push"]) == 1
        assert ops_main(["record", "refine", "gamma", "drop", "wiki/gamma.md", "--no-push", "--confirm-protected"]) == 0
    assert ops_protect.list_levels(root=kb) == {}


def test_the_nightly_leftovers_hold_back_only_the_protected_change(kb, capsys):  # noqa: F811
    ops_protect.set_level("alpha", "content", root=kb)
    append(kb, "alpha", "An unapproved edit.\n")
    append(kb, "gamma", "A free edit.\n")
    keep = core._hold_back_protected(kb, ["wiki/alpha.md", "wiki/gamma.md"])
    assert keep == ["wiki/gamma.md"]
    assert "alpha is protected and the page is changed: left uncommitted" in capsys.readouterr().out
    pv.write(kb, {})                                     # a hand edit that lifts the lock is held back too
    keep = core._hold_back_protected(kb, ["wiki/gamma.md", pv.PROTECT_REL])
    assert keep == ["wiki/gamma.md"]


def test_a_damaged_committed_file_refuses_page_changes_until_it_is_repaired(kb):  # noqa: F811
    ops_protect.set_level("alpha", "structure", root=kb)
    with open(os.path.join(kb, pv.PROTECT_REL), "w", encoding="utf-8") as f:
        f.write("{not json")
    git(kb, "add", pv.PROTECT_REL)
    git(kb, "commit", "-q", "-m", "chore: a raw edit (test only)")
    core.begin("refine", "edit", "x", root=kb)
    append(kb, "gamma", "Any page.\n")
    with pytest.raises(core.OpsError, match="in the last commit"):
        core.commit(root=kb)
    core.abort(root=kb)
    n = commits(kb)
    session(kb, lambda: pv.write(kb, {"alpha": "structure"}))   # the repair itself is allowed
    assert commits(kb) == n + 1 and ops_protect.list_levels(root=kb) == {"alpha": "structure"}


def test_a_confirmed_delete_leaves_a_hand_edited_file_alone(kb):  # noqa: F811
    ops_protect.set_level("beta", "structure", root=kb)
    pv.write(kb, {"beta": "structure", "gamma": "content"})      # edited by hand, not part of the step
    core.begin("refine", "delete", "x", root=kb)
    os.remove(page_path(kb, "beta"))
    core.commit(root=kb, confirm_protected=True)
    assert pv.load(kb) == {"beta": "structure", "gamma": "content"}


def test_a_held_rename_keeps_its_new_page_back_too(kb):  # noqa: F811
    ops_protect.set_level("beta", "structure", root=kb)
    os.rename(page_path(kb, "beta"), page_path(kb, "beta-renamed"))
    keep = core._hold_back_protected(kb, ["wiki/beta.md", "wiki/beta-renamed.md", "wiki/gamma.md"])
    assert keep == ["wiki/gamma.md"]


def test_the_repair_of_a_damaged_file_cannot_carry_page_changes(kb):  # noqa: F811
    ops_protect.set_level("alpha", "content", root=kb)
    with open(os.path.join(kb, pv.PROTECT_REL), "w", encoding="utf-8") as f:
        f.write("{not json")
    git(kb, "add", pv.PROTECT_REL)
    git(kb, "commit", "-q", "-m", "chore: a raw edit (test only)")
    core.begin("refine", "edit", "x", root=kb)
    pv.write(kb, {})
    append(kb, "alpha", "Changed under cover of the repair.\n")
    with pytest.raises(core.OpsError, match="on its own"):
        core.commit(root=kb)
    core.abort(root=kb)
