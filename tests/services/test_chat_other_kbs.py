"""The chat agent's other knowledge bases (ticked in the panel) and the conversational answer style: which ids resolve,
what the system prompt says, and the read policy that opens their wiki/ and text raw/ files for the running turn only.
Temp folders only; no model, no network."""
import os

import pytest

from kb_distillery.services import chat as chat_data
from kb_distillery.services import chat_agent


@pytest.fixture
def bases(tmp_path):
    def kb(name, wiki=True):
        root = tmp_path / name
        if wiki:
            (root / "wiki").mkdir(parents=True)
            (root / "wiki" / "page.md").write_text("# Page\n")
            (root / "raw").mkdir()
            (root / "raw" / "note.md").write_text("text\n")
            (root / "raw" / "paper.pdf").write_bytes(b"%PDF-1.4")
        else:
            root.mkdir()
        return str(root)

    listing = {"kbs": [
        {"id": "own", "name": "Own", "root": kb("own"), "active": True},
        {"id": "other", "name": "Other KB", "root": kb("other")},
        {"id": "broken", "name": "Broken", "root": kb("broken"), "error": "bad kb.toml"},
        {"id": "empty", "name": "Empty", "root": kb("empty", wiki=False)},
    ]}
    return tmp_path, listing


def test_only_a_loading_other_kb_with_a_wiki_resolves(bases):
    _, listing = bases
    got = chat_agent.resolve_other_kbs(["own", "other", "broken", "empty", "unknown", "other"], listing)
    assert [k.id for k in got] == ["other"] and got[0].name == "Other KB"
    assert chat_agent.resolve_other_kbs([], listing) == ()


def test_the_system_prompt_names_their_folders_and_how_to_cite_them(bases):
    _, listing = bases
    kbs = chat_agent.resolve_other_kbs(["other"], listing)
    text = chat_agent.other_kbs_section(kbs)
    assert "Other KB (`other`)" in text and f"`{kbs[0].wiki}/`" in text and "**Title** (knowledge base name)" in text


def test_their_wiki_and_text_raw_are_readable_only_during_the_turn(bases):
    _, listing = bases
    (other,) = chat_agent.resolve_other_kbs(["other"], listing)
    page = os.path.join(other.wiki, "page.md")
    note = os.path.join(other.raw, "note.md")
    pdf = os.path.join(other.raw, "paper.pdf")
    outside = os.path.join(os.path.dirname(other.root), "own", "wiki", "page.md")
    assert not chat_agent.tool_policy("Read", {"file_path": page}).allow
    token = chat_agent.OTHER_KBS.set((other,))
    try:
        assert chat_agent.tool_policy("Read", {"file_path": page}).allow
        assert chat_agent.tool_policy("Read", {"file_path": note}).allow
        assert not chat_agent.tool_policy("Read", {"file_path": pdf}).allow       # raw through one door: text only
        assert not chat_agent.tool_policy("Read", {"file_path": outside}).allow   # a base nobody ticked stays shut
    finally:
        chat_agent.OTHER_KBS.reset(token)
    assert not chat_agent.tool_policy("Read", {"file_path": page}).allow


def test_answers_are_conversational_in_both_backends():
    assert chat_data.ANSWER_STYLE in chat_data.FIXED_SUFFIX
    assert chat_data.ANSWER_STYLE in chat_agent.AGENT_WORKFLOW
    assert "Read 3–8 pages" not in chat_agent.AGENT_WORKFLOW


def test_six_modes_in_order_for_the_base_and_the_research_kit():
    want = ["Ask", "Brainstorm", "All I know", "Learn", "Critique", "Draft"]
    assert [p["title"] for p in chat_data.list_prompts(extra_dirs=[])] == want
    research = os.path.join(os.path.dirname(chat_data.PROMPTS_DIR), "..", "kits", "research", "prompts")
    assert [p["title"] for p in chat_data.list_prompts(extra_dirs=[research])] == want


def test_grep_and_glob_reach_their_wiki_but_never_their_root(bases):
    _, listing = bases
    (other,) = chat_agent.resolve_other_kbs(["other"], listing)
    token = chat_agent.OTHER_KBS.set((other,))
    try:
        assert chat_agent.tool_policy("Grep", {"pattern": "x", "path": other.wiki}).allow
        assert chat_agent.tool_policy("Glob", {"pattern": "*.md", "path": other.wiki}).allow
        assert not chat_agent.tool_policy("Grep", {"pattern": "x", "path": other.root}).allow
        assert not chat_agent.tool_policy("Read", {"file_path": os.path.join(other.root, "kb.toml")}).allow
    finally:
        chat_agent.OTHER_KBS.reset(token)
