"""Shared source records: id parsing, store path, parsers on small fixtures, merge, cites_within. No network."""
import io
import json
import os
from contextlib import contextmanager

import pytest

from kb_distillery.ingest import arxiv_meta, source_records as sr

ATOM = b"""<?xml version="1.0"?>
<feed xmlns="http://www.w3.org/2005/Atom" xmlns:arxiv="http://arxiv.org/schemas/atom">
<entry><id>http://arxiv.org/abs/2603.20617v2</id><updated>2026-03-25T10:00:00Z</updated>
<published>2026-03-20T09:00:00Z</published><title>A  Test
 Paper</title>
<author><name>Ada Octocat</name></author><author><name>Bo Doe</name></author>
<arxiv:comment>12 pages</arxiv:comment><arxiv:journal_ref>J. Tests 1 (2026)</arxiv:journal_ref>
<arxiv:primary_category term="econ.TH"/><category term="econ.TH"/><category term="cs.AI"/></entry></feed>"""

OPENALEX = {
    "title": "A Test Paper", "doi": "https://doi.org/10.48550/arxiv.2603.20617", "publication_date": "2026-03-20",
    "cited_by_count": 7,
    "authorships": [{"author": {"id": "https://openalex.org/A1", "display_name": "Ada Octocat",
                                "orcid": "https://orcid.org/0000-0000-0000-0001"},
                     "institutions": [{"id": "https://openalex.org/I9", "display_name": "Example Univ",
                                       "ror": "https://ror.org/abc", "country_code": "US"}]}],
    "primary_location": {"source": {"display_name": "Journal of Tests"}, "license": "cc-by"},
}
S2 = {"citationCount": 12, "influentialCitationCount": 1, "venue": "TestConf",
      "references": [{"externalIds": {"ArXiv": "2001.00001", "DOI": "10.1000/X"}}, {"externalIds": {}}, {"externalIds": None}]}


@pytest.fixture(autouse=True)
def store(tmp_path, monkeypatch):
    monkeypatch.setenv("KB_SOURCES_DIR", str(tmp_path / "sources"))
    monkeypatch.setattr(sr, "SLEEP", lambda s: None)
    monkeypatch.setattr(arxiv_meta, "SLEEP", lambda s: None)
    monkeypatch.setattr(sr, "_last", {})
    return tmp_path / "sources"


def fake_opener(routes, calls=None):
    """routes: [(url substring, bytes | dict | list | Exception)]; first match wins."""
    @contextmanager
    def opener(req, timeout=None):
        url = req.full_url
        if calls is not None:
            calls.append(url)
        for key, val in routes:
            if key in url:
                if isinstance(val, Exception):
                    raise val
                yield io.BytesIO(val if isinstance(val, bytes) else json.dumps(val).encode())
                return
        raise AssertionError("unexpected url " + url)
    return opener


def http_error(code):
    return sr.urllib.error.HTTPError("u", code, "x", {}, None)


def test_canonical_id_forms():
    c = sr.canonical_id
    assert c("2603.20617") == "arxiv:2603.20617"
    assert c("arXiv:2603.20617v2") == "arxiv:2603.20617"
    assert c("https://arxiv.org/abs/2603.20617v3") == "arxiv:2603.20617"
    assert c("https://arxiv.org/pdf/2603.20617.pdf") == "arxiv:2603.20617"
    assert c("hep-th/9901001") == "arxiv:hep-th/9901001"
    assert c("doi:10.1000/ABC.1") == "doi:10.1000/abc.1"
    assert c("https://doi.org/10.1000/abc.1") == "doi:10.1000/abc.1"
    assert c("10.48550/arXiv.2603.20617") == "arxiv:2603.20617"
    assert c("not an id") is None and c("") is None


def test_record_path_from_env_and_safe_name(store):
    p = sr.record_path("arxiv:2603.20617")
    assert p == str(store / "arxiv_2603.20617.json")
    q = sr.record_path("doi:10.1000/a/b")
    assert os.path.dirname(q) == str(store) and "/" not in os.path.basename(q)
    assert q != sr.record_path("doi:10.1000/a_b")


def test_default_dir_uses_xdg(monkeypatch, tmp_path):
    monkeypatch.delenv("KB_SOURCES_DIR")
    monkeypatch.setenv("XDG_CACHE_HOME", str(tmp_path / "xdg"))
    assert sr.sources_dir() == str(tmp_path / "xdg" / "kb-distillery" / "sources")


def test_parse_arxiv():
    f = sr.parse_arxiv(ATOM)["2603.20617"]
    assert f["title"] == "A Test Paper" and f["versions"] == 2
    assert f["authors"] == [{"name": "Ada Octocat"}, {"name": "Bo Doe"}]
    assert f["published"] == "2026-03-20" and f["updated"] == "2026-03-25"
    assert f["categories"] == ["econ.TH", "cs.AI"] and f["primary_category"] == "econ.TH"
    assert f["comment"] == "12 pages" and f["journal_ref"] == "J. Tests 1 (2026)"
    assert "license" not in f and "doi" not in f


def test_parse_openalex():
    f = sr.parse_openalex(OPENALEX)
    assert "doi" not in f            # the arXiv DOI is the id, not a publisher DOI
    a = f["authors"][0]
    assert a["openalex"] == "A1" and a["orcid"] == "0000-0000-0000-0001"
    assert a["institutions"] == [{"name": "Example Univ", "openalex": "I9", "ror": "abc", "country": "US"}]
    assert f["venue"] == "Journal of Tests" and f["license"] == "cc-by" and f["citations"] == {"count": 7}


def test_parse_s2_and_hf():
    f = sr.parse_s2(S2)
    assert f["citations"] == {"count": 12, "influential": 1} and f["venue"] == "TestConf"
    assert f["references"] == {"arxiv": ["2001.00001"], "doi": ["10.1000/x"]}
    h = sr.parse_hf({"githubRepo": "https://github.com/octocat/x"}, [{"id": "octocat/m"}], [])
    assert h == {"code": ["https://github.com/octocat/x"], "models": ["octocat/m"]}
    assert sr.parse_hf({}, [], []) == {}


def test_fetch_all_sources_and_cache(store):
    calls = []
    sr.OPENER = fake_opener([
        ("export.arxiv.org", ATOM), ("api.openalex.org", OPENALEX), ("/references", {"data": [{"citedPaper": r} for r in S2["references"]]}),
        ("semanticscholar", {k: v for k, v in S2.items() if k != "references"}),
        ("/api/papers/", {"githubRepo": "https://github.com/octocat/x"}),
        ("/api/models", [{"id": "octocat/m"}]), ("/api/datasets", []),
    ], calls)
    try:
        rep = sr.fetch(["arXiv:2603.20617v2"])
        assert rep["arxiv:2603.20617"]["ok"] == ["arxiv", "openalex", "s2", "hf"]
        rec = sr.load("2603.20617")
        assert rec["arxiv"] == "2603.20617" and rec["title"] == "A Test Paper"
        assert rec["authors"][0]["openalex"] == "A1"          # arXiv names did not clobber OpenAlex authors
        assert rec["citations"]["count"] == 12 and rec["citations"]["as_of"]
        assert rec["code"] and set(rec["fetched"]) == {"arxiv", "openalex", "s2", "hf"}
        n = len(calls)
        again = sr.fetch(["2603.20617"])
        assert len(calls) == n and again["arxiv:2603.20617"]["cached"] == ["arxiv", "openalex", "s2", "hf"]
        sr.fetch(["2603.20617"], refresh=True, only=["s2"])
        assert len(calls) == n + 2
    finally:
        sr.OPENER = None


def test_failed_source_keeps_old_fields_and_stamp_unset():
    sr.save(sr.merge(sr._new_record("arxiv:2603.20617"), "arxiv", {"title": "Old title"}))
    sr.OPENER = fake_opener([("api.openalex.org", http_error(500)), ("semanticscholar", http_error(404)),
                             ("/api/", [])])
    try:
        rep = sr.fetch(["2603.20617"], only=["openalex", "s2", "hf"])["arxiv:2603.20617"]
        assert "openalex" in rep["failed"] and rep["missing"] == ["s2"] and "hf" in rep["ok"]
        rec = sr.load("2603.20617")
        assert rec["title"] == "Old title"
        assert set(rec["fetched"]) == {"arxiv", "hf"}        # openalex (failed) and s2 (404) retry next time
    finally:
        sr.OPENER = None


def test_doi_record_skips_arxiv_and_hf():
    calls = []
    sr.OPENER = fake_opener([("api.openalex.org", {"title": "Journal paper", "doi": "https://doi.org/10.1000/j.1"}),
                             ("/references", {"data": []}), ("semanticscholar", S2)], calls)
    try:
        rep = sr.fetch(["https://doi.org/10.1000/J.1"])["doi:10.1000/j.1"]
        assert rep["ok"] == ["openalex", "s2"]
        assert sr.load("doi:10.1000/j.1")["doi"] == "10.1000/j.1"
        assert not any("arxiv.org" in u or "huggingface" in u for u in calls)
    finally:
        sr.OPENER = None


def test_cites_within():
    for cid, refs in (("arxiv:1111.1111", {"arxiv": ["2222.2222"], "doi": []}),
                      ("arxiv:2222.2222", {"arxiv": [], "doi": ["10.1000/x"]}),
                      ("doi:10.1000/x", {"arxiv": ["1111.1111"], "doi": []})):
        sr.save({"id": cid, "references": refs})
    out = sr.cites_within(["arxiv:1111.1111", "2222.2222", "doi:10.1000/x", "arxiv:9999.9999"])
    assert out == {"arxiv:1111.1111": ["arxiv:2222.2222"], "arxiv:2222.2222": ["doi:10.1000/x"],
                   "doi:10.1000/x": ["arxiv:1111.1111"], "arxiv:9999.9999": []}


def test_kb_source_ids(tmp_path):
    w = tmp_path / "wiki"
    w.mkdir()
    (w / "a.md").write_text('---\ntitle: A\nsource: "arxiv:2603.20617v2"\n---\nbody source: doi:10.9/no\n')
    (w / "b.md").write_text("---\nsource: doi:10.1000/J.1\n---\n")
    (w / "c.md").write_text("---\nsource: https://example.com/x\n---\n")
    assert sr.kb_source_ids(str(w)) == ["arxiv:2603.20617", "doi:10.1000/j.1"]


def test_canonical_id_edge_cases():
    assert sr.canonical_id("10.48550/arXiv.math.GT/0309136") == sr.canonical_id("arXiv:math.GT/0309136") == "arxiv:math.GT/0309136"
    assert sr.canonical_id("doi:10.1002/x(199806)49(8)") == "doi:10.1002/x(199806)49(8)"
    assert sr.canonical_id("https://doi.org/10.1000/x).") == "doi:10.1000/x"


def test_load_ignores_non_object(store):
    os.makedirs(store)
    open(sr.record_path("arxiv:1111.1111"), "w").write("[]")
    assert sr.load("arxiv:1111.1111") is None


def test_retry_after_429_then_ok():
    state = {"n": 0}

    @contextmanager
    def opener(req, timeout=None):
        state["n"] += 1
        if state["n"] < 3:
            raise sr.urllib.error.HTTPError("u", 429, "x", {"Retry-After": "2"}, None)
        yield io.BytesIO(b'{"ok": 1}')
    sr.OPENER = opener
    try:
        assert sr._get_json("s2", "https://x/y") == {"ok": 1} and state["n"] == 3
    finally:
        sr.OPENER = None


def test_refs_are_paged():
    pages = iter([{"data": [{"citedPaper": {"externalIds": {"ArXiv": "1111.1111"}}}], "next": 1},
                  {"data": [{"citedPaper": {"externalIds": {"ArXiv": "2222.2222"}}}]}])
    sr.OPENER = fake_opener([("/references", None)])
    try:
        calls = []
        def get(src, url):
            calls.append(url)
            return {"citationCount": 1} if "/references" not in url else next(pages)
        orig, sr._get_json = sr._get_json, get
        try:
            f = sr._fetch_s2("arxiv:3333.3333")
        finally:
            sr._get_json = orig
        assert f["references"]["arxiv"] == ["1111.1111", "2222.2222"] and "offset=1" in calls[-1]
    finally:
        sr.OPENER = None


def test_s2_references_are_canonical():
    f = sr.parse_s2({"references": [{"externalIds": {"DOI": "10.48550/arXiv.2001.00002"}},
                                    {"externalIds": {"ArXiv": "math.gt/0309136"}}]})
    assert f["references"] == {"arxiv": ["2001.00002", "math.GT/0309136"], "doi": []}
