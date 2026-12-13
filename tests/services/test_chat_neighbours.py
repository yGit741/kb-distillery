"""The chat agent's neighbour knowledge bases (flag graph.all-kbs, the composer's "neighbours" box): the near lookup
and the wiki pages of the other knowledge bases with page vectors open only for a turn that asked, never for a scoped
chat. Temp folders only; no model, no network."""
import os

import pytest

from kb_distillery.search import near
from kb_distillery.services import chat_agent

CMD = "python3 -m kb_distillery.search.near pages double-descent"


@pytest.fixture
def other(tmp_path, monkeypatch):
    root = tmp_path / "other"
    (root / "wiki").mkdir(parents=True)
    (root / "wiki" / "page.md").write_text("# Page\n")
    (root / "notes.md").write_text("not a wiki page\n")
    from kb_distillery.services import kb as kb_svc
    monkeypatch.setattr(near, "roots", lambda: {"other": str(root), "broken": str(root)})
    monkeypatch.setattr(kb_svc, "listing", lambda: {"kbs": [{"id": "other", "error": ""}]})
    return root


def _with(on):
    token = chat_agent.NEIGHBOURS.set(on)
    return token


def test_the_lookup_runs_only_in_a_turn_that_asked_and_never_scoped():
    token = _with(False)
    try:
        assert not chat_agent._bash_allowed(CMD)
        chat_agent.NEIGHBOURS.set(True)
        assert chat_agent._bash_allowed(CMD)
        assert not chat_agent._bash_allowed(CMD, scope=object())
    finally:
        chat_agent.NEIGHBOURS.reset(token)


def test_only_wiki_pages_of_another_kb_open_and_only_during_the_turn(other):
    page = os.path.realpath(other / "wiki" / "page.md")
    loose = os.path.realpath(other / "notes.md")
    token = _with(False)
    try:
        assert not chat_agent._readable(page)
        chat_agent.NEIGHBOURS.set(True)
        assert chat_agent._readable(page)
        assert not chat_agent._readable(loose)
    finally:
        chat_agent.NEIGHBOURS.reset(token)


def test_a_kb_that_does_not_load_opens_nothing(other, monkeypatch):
    from kb_distillery.services import kb as kb_svc
    monkeypatch.setattr(kb_svc, "listing", lambda: {"kbs": [{"id": "other", "error": "bad kb.toml"}]})
    token = _with(True)
    try:
        assert not chat_agent._readable(os.path.realpath(other / "wiki" / "page.md"))
    finally:
        chat_agent.NEIGHBOURS.reset(token)
