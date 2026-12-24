"""A reviewed paper: the transcript route behind the "Ingested Source" tab and the post tab's label."""
import os
from unittest import mock

import pytest
from fastapi.testclient import TestClient

from kb_distillery.config import kb as kbconfig
from kb_distillery.config import paths
from kb_distillery.server.app import create_app
from kb_distillery.server.models.corpus import RawTranscript
from kb_distillery.server.models.pages import PageDetail
from kb_distillery.services import corpus
from kb_distillery.services import pages as svc


@pytest.fixture(scope="module")
def client():
    with TestClient(create_app()) as c:
        yield c


@pytest.fixture
def raw(tmp_path):
    d = tmp_path / "raw" / "printed-docs"
    d.mkdir(parents=True)
    (d / "2026-paper.pdf").write_bytes(b"%PDF-1.4 not really")
    (d / "2026-note.md").write_text("post")
    with mock.patch.object(corpus, "ROOT", str(tmp_path)):
        yield tmp_path


TEXT = "[transcript of pages 1-1]\n\nA figure ![Figure 3](figure:0123456789ab/p0012/1) and $x^2$."


@pytest.mark.flag("parsed-pdf", True)
def test_transcript_returns_the_stored_markdown(client, raw):
    with mock.patch("kb_distillery.ingest.extract.transcript", return_value=TEXT) as t:
        r = client.get("/api/raw/raw/printed-docs/2026-paper.pdf/transcript")
    assert r.status_code == 200
    body = RawTranscript.model_validate(r.json())
    assert body.available and body.markdown == TEXT and body.path == "raw/printed-docs/2026-paper.pdf"
    assert t.call_args.args[0].endswith("2026-paper.pdf")


@pytest.mark.flag("parsed-pdf", False)
def test_transcript_is_unavailable_while_the_flag_is_off(client, raw):
    r = client.get("/api/raw/raw/printed-docs/2026-paper.pdf/transcript")      # the real extract.transcript
    assert r.status_code == 200
    assert RawTranscript.model_validate(r.json()).model_dump() == {
        "path": "raw/printed-docs/2026-paper.pdf", "available": False, "markdown": ""}


@pytest.mark.flag("parsed-pdf", True)
def test_transcript_of_a_pdf_without_stored_pages_is_unavailable(client, raw):
    r = client.get("/api/raw/raw/printed-docs/2026-paper.pdf/transcript")
    assert r.status_code == 200 and r.json()["available"] is False


def test_transcript_of_a_missing_file_is_404(client, raw):
    assert client.get("/api/raw/raw/printed-docs/nope.pdf/transcript").status_code == 404


def _kb(tmp_path, reviewer):
    data = {"digest": {"profile": "review", "review": {"reviewer": reviewer} if reviewer is not None else {}}}
    return kbconfig.KbConfig(id="t", name="T", root=str(tmp_path), path=str(tmp_path / "kb.toml"),
                             schema_version=kbconfig.SCHEMA_VERSION, git_root=None, data=data)


def _pages(review):
    fm = {"type": "paper", "title": "P"}
    if review:
        fm["review"] = 609
        fm["raw"] = ["raw/printed-docs/2026-paper.pdf", "raw/printed-docs/2026-note.md"]
    return {"p": ("p.md", fm, "# P\n\nbody\n")}


@pytest.mark.parametrize("reviewer,label", [("Dana", "Dana's Post"), ("", "Post"), (None, "Post")])
def test_review_label_comes_from_the_kb_config(client, tmp_path, monkeypatch, reviewer, label):
    monkeypatch.setattr(paths, "KB", _kb(tmp_path, reviewer))
    monkeypatch.setattr(svc, "load_pages", lambda root=None: _pages(True))
    r = client.get("/api/pages/p")
    assert r.status_code == 200
    body = r.json()
    PageDetail.model_validate(body)
    assert body["review_label"] == label
    assert body["frontmatter"]["raw"] == ["raw/printed-docs/2026-paper.pdf", "raw/printed-docs/2026-note.md"]


def test_a_page_without_review_has_no_label(client, tmp_path, monkeypatch):
    monkeypatch.setattr(paths, "KB", _kb(tmp_path, "Dana"))
    monkeypatch.setattr(svc, "load_pages", lambda root=None: _pages(False))
    assert "review_label" not in client.get("/api/pages/p").json()
