"""A kb without the review profile gets exactly the pages it got before the profile's new page types.

The files in tests/testdata/review/plain_draft were recorded from the code as it was before that change
(KB_UPDATE_GOLDEN=1 writes them again; a change there is a change for every other kb)."""
import json
import os

from kb_distillery.ingest import draft, review

GOLDEN = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "testdata", "review", "plain_draft")
CLAIMS = {"raw": "raw/printed-docs/2024-x.pdf", "title": "Low rank by descent", "authors": ["Octo Cat"], "year": 2024,
          "url": "https://arxiv.org/abs/2401.00001", "citekey": "cat2024", "problem": "Why is the rank low?",
          "method": "Gradient flow.", "results": ["Rank stays low.", "It holds at depth 3."],
          "equations": [{"label": "Flow", "latex": "\\dot W = -\\nabla L", "variables": {"W": "weights"}}],
          "concepts": ["agents", "tensor-rank"], "open_questions": ["Does depth lower the rank further?"]}
PLAN = {"wiki_slug": "paper-2024-x", "type": "paper", "raws": [CLAIMS["raw"]], "areas": ["agents"], "depth": "full",
        "link_existing": {"tensor-rank": "tensor-rank"}, "create_concepts": [], "moc_updates": [],
        "question_updates": [{"action": "create", "slug": "q-does-depth-lower-the-rank-further",
                              "text": "Does depth lower the rank further?"}]}


def test_plain_digest_writes_the_same_pages(tmp_path, monkeypatch):
    sdir = tmp_path / "s"
    (tmp_path / "wiki").mkdir()
    sdir.mkdir()
    (sdir / "claims.json").write_text(json.dumps(CLAIMS))
    (sdir / "plan.json").write_text(json.dumps(PLAN))
    monkeypatch.setattr(draft, "ROOT", str(tmp_path))
    monkeypatch.setattr(draft, "session_dir", lambda _sha: str(sdir))
    monkeypatch.setattr(draft, "load_session", lambda _sha: {"depth": "full"})
    monkeypatch.setattr(draft, "wiki_titles", lambda: {"theme-agents": "Agents", "tensor-rank": "Tensor rank"})
    monkeypatch.setattr(draft, "TOPIC_SLUGS", ["agents"])
    monkeypatch.setattr(review, "conf", lambda cfg=None: None)
    draft.run_draft("s")
    got = {f.name: f.read_text() for f in sorted((sdir / "staging").iterdir())}
    if os.environ.get("KB_UPDATE_GOLDEN"):
        os.makedirs(GOLDEN, exist_ok=True)
        for name, text in got.items():
            with open(os.path.join(GOLDEN, name), "w", encoding="utf-8") as f:
                f.write(text)
    want = {n: open(os.path.join(GOLDEN, n), encoding="utf-8").read() for n in sorted(os.listdir(GOLDEN))}
    assert got == want
    assert sorted(got) == ["paper-2024-x.md", "q-does-depth-lower-the-rank-further.md"]
