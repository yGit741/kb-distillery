"""Flag `drafts.capture`: /api/draft-space, drafts outside every knowledge base. No test touches the network: the video
and page fetchers are replaced (the tests of `_get` itself talk to a throwaway server on this machine's loopback), and
promote runs against knowledge bases made in a temp bases dir."""
import contextlib
import gzip
import http.client
import os
import socket
import subprocess
import threading
import time

import pytest
from fastapi.testclient import TestClient

from kb_distillery import init_kb
from kb_distillery.config import kb as kbconfig
from kb_distillery.server.app import create_app
from kb_distillery.services import draft_space as svc

ORIGIN = {"Origin": "http://127.0.0.1:8765"}
BASE = "/api/draft-space"

DESCRIPTION = """Get the free toolkit (all prompts and skills) → https://example.com/free-toolkit
\U0001F680 Join my accelerator → https://example.com/accelerator

LINKS MENTIONED IN THIS VIDEO
• Styles (design systems): https://styles.example.org
• Ad archive: https://www.facebook.com/ads/library
• Fonts: https://www.fonts.example.org
• Word-level timestamps: https://github.com/example/whisper
• Ad library: https://www.youtube.com/redirect?event=video_description&q=https%3A%2F%2Fads.example.org%2Flibrary&v=abcdefghijk

CONNECT WITH ME
LinkedIn → https://linkedin.com/in/octocat

CHAPTERS
00:00 Intro https://www.youtube.com/watch?v=abcdefghijk
00:40 First https://www.youtube.com/watch?v=abcdefghijk&t=40s
"""


@pytest.fixture
def bases(monkeypatch, tmp_path):
    out = tmp_path / "kbs"
    out.mkdir()
    monkeypatch.setenv("KB_BASES_DIR", str(out))
    for k in ("KB", "KB_ROOT", kbconfig.READ_ONLY_ENV):
        monkeypatch.delenv(k, raising=False)
    return out


@pytest.fixture
def client(bases):
    with TestClient(create_app()) as c:
        yield c


def _video(url):
    return {"title": "A design video", "name": "a-design-video-abcdefghijk.md", "data": b"# A design video\n\n## Transcript\n\n[0:00:00] hello\n",
            "links": svc.classify_links(DESCRIPTION, "https://www.youtube.com/watch?v=abcdefghijk"), "meta": {"transcript": True}}


def _new(client, title="Design skill"):
    r = client.post(BASE, json={"title": title}, headers=ORIGIN)
    assert r.status_code == 200, r.text
    return r.json()


@pytest.mark.flag("drafts.capture", False)
def test_off_serves_nothing(client, bases):
    assert client.get(BASE).status_code == 404
    assert client.post(BASE, json={"title": "x"}, headers=ORIGIN).status_code == 404
    assert not (bases / ".drafts").exists()


def test_links_of_a_description_are_ticked_only_when_they_read_as_sources():
    links = {l["url"]: l for l in svc.classify_links(DESCRIPTION, "https://www.youtube.com/watch?v=abcdefghijk")}
    picked = {u for u, l in links.items() if l["picked"]}
    assert picked == {"https://styles.example.org", "https://www.fonts.example.org", "https://github.com/example/whisper",
                      "https://ads.example.org/library",                    # the redirect link is its target
                      "https://www.facebook.com/ads/library"}               # a social host listed as a source is a source
    assert set(links) - picked == {"https://example.com/free-toolkit", "https://example.com/accelerator",
                                   "https://linkedin.com/in/octocat"}       # promotion and profiles stay unticked
    assert links["https://styles.example.org"]["label"] == "Styles (design systems)"
    assert links["https://example.com/accelerator"]["label"] == "Join my accelerator"
    assert links["https://linkedin.com/in/octocat"]["why"] == "a profile page"
    assert not any("watch?v=abcdefghijk" in u for u in links)               # chapter stamps of the same video are dropped


@pytest.mark.parametrize("url", ["file:///etc/hosts", "http://127.0.0.1:1/x", "http://localhost/x", "ftp://example.org/a",
                                 "http://user:pw@10.0.0.1/", "not a url"])
def test_only_public_web_addresses_are_fetched(url):
    with pytest.raises(svc.DraftError) as e:
        svc.check_url(url)
    assert e.value.status == 422


@pytest.mark.flag("drafts.capture", True)
def test_a_draft_holds_dropped_files_outside_every_knowledge_base(client, bases):
    draft = _new(client)
    assert draft["items"] == [] and draft["title"] == "Design skill"
    r = client.post(f"{BASE}/{draft['id']}/files", headers=ORIGIN,
                    files=[("files", ("My notes.md", b"# notes\n", "text/markdown")), ("files", ("empty.pdf", b"", "application/pdf"))])
    assert r.status_code == 200, r.text
    body = r.json()
    assert [i["name"] for i in body["draft"]["items"]] == ["My-notes.md"]
    assert body["refused"] == [{"name": "empty.pdf", "reason": "the file is empty"}]
    item = body["draft"]["items"][0]
    assert (bases / ".drafts" / draft["id"] / "items" / item["id"] / "My-notes.md").read_bytes() == b"# notes\n"
    assert kbconfig.discover() == {}                                        # the dot folder is not a knowledge base
    rows = client.get(BASE).json()["drafts"]
    assert [(d["id"], d["items"]) for d in rows] == [(draft["id"], 1)]
    assert client.delete(f"{BASE}/{draft['id']}/items/{item['id']}", headers=ORIGIN).json()["items"] == []
    assert client.delete(f"{BASE}/{draft['id']}", headers=ORIGIN).json()["drafts"] == []
    assert not (bases / ".drafts" / draft["id"]).exists()


@pytest.mark.flag("drafts.capture", True)
def test_a_video_gives_its_transcript_and_ticked_links_and_ticked_links_are_fetched_once(client, monkeypatch):
    fetched = []

    def page(url):
        fetched.append(url)
        if "fonts" in url:
            raise svc.DraftError(502, "the page could not be fetched: timed out")
        return {"title": f"Page {len(fetched)}", "name": f"page-{len(fetched)}.html", "data": b"<html>x</html>",
                "links": [{"url": "https://deeper.example.org", "label": "deeper", "picked": True, "why": "", "item": "", "error": ""}],
                "meta": {}}

    monkeypatch.setattr(svc, "fetch_video", _video)
    monkeypatch.setattr(svc, "fetch_page", page)
    monkeypatch.setattr(svc, "check_url", lambda u: u)
    draft = _new(client)
    url = f"{BASE}/{draft['id']}"
    got = client.post(url + "/urls", json={"url": "https://www.youtube.com/watch?v=abcdefghijk"}, headers=ORIGIN).json()
    video = got["items"][0]
    assert video["kind"] == "video" and video["name"].endswith(".md") and len(video["links"]) == 8
    # untick one source, keep three
    keep = [l["url"] for l in video["links"] if l["picked"] and "ads" not in l["url"]]
    got = client.put(f"{url}/items/{video['id']}/links", json={"picked": keep}, headers=ORIGIN).json()
    assert sum(l["picked"] for l in got["items"][0]["links"]) == 3
    got = client.post(f"{url}/items/{video['id']}/links/fetch", headers=ORIGIN).json()
    assert sorted(fetched) == sorted(keep)                                   # only the ticked ones, nothing unticked
    pages = [i for i in got["items"] if i["kind"] == "page"]
    assert len(pages) == 2 and all(p["from_item"] == video["id"] and p["links"] == [] for p in pages)     # one level deep
    links = {l["url"]: l for l in got["items"][0]["links"]}
    assert links["https://www.fonts.example.org"]["error"].startswith("the page could not be fetched")
    assert links["https://styles.example.org"]["item"] == pages[0]["id"]
    # a second run fetches only what is still missing
    fetched.clear()
    client.post(f"{url}/items/{video['id']}/links/fetch", headers=ORIGIN)
    assert fetched == ["https://www.fonts.example.org"]


@pytest.mark.flag("drafts.capture", True)
def test_unknown_ids_and_bad_addresses(client):
    assert client.get(f"{BASE}/nope").status_code == 404
    assert client.get(f"{BASE}/..%2F..%2Fetc").status_code == 404
    draft = _new(client)
    assert client.post(f"{BASE}/{draft['id']}/urls", json={"url": "http://127.0.0.1:9/x"}, headers=ORIGIN).status_code == 422
    assert client.delete(f"{BASE}/{draft['id']}/items/i999-zzzz", headers=ORIGIN).status_code == 404
    assert client.post(f"{BASE}/{draft['id']}/promote", json={"kb": "nope"}, headers=ORIGIN).status_code == 404


@pytest.mark.flag("drafts.capture", True)
def test_promote_puts_the_files_in_the_chosen_knowledge_base_only(client, bases):
    for kb_id in ("thesis", "productivity"):
        init_kb.create(kb_id, kb_id.title(), "base", str(bases))
    draft = _new(client)
    url = f"{BASE}/{draft['id']}"
    assert client.post(url + "/promote", json={"kb": "productivity"}, headers=ORIGIN).status_code == 422      # empty
    client.post(url + "/files", headers=ORIGIN, files=[("files", ("design-video.md", b"# Design video\n\nTranscript text.\n", "text/markdown"))])
    r = client.post(url + "/promote", json={"kb": "productivity"}, headers=ORIGIN)
    assert r.status_code == 200, r.text
    out = r.json()
    assert out["kb"] == "productivity" and out["commit"]
    assert [f["status"] for f in out["files"]] == ["added"]
    assert out["draft"]["items"][0]["promoted_to"] == ["productivity"]
    assert [p["kb"] for p in out["draft"]["promoted"]] == ["productivity"]

    def commits(kb_id):
        log = subprocess.run(["git", "-C", str(bases / kb_id), "log", "--oneline"], capture_output=True, text=True, check=True)
        return len(log.stdout.splitlines())

    assert commits("productivity") == 2 and commits("thesis") == 1          # the other knowledge base never saw it
    raw = [os.path.join(d, f) for d, _dirs, files in os.walk(bases / "productivity" / "raw") for f in files]
    assert any(p.endswith("design-video.md") for p in raw)
    assert not any(f.endswith(".md") for _d, _dirs, files in os.walk(bases / "thesis" / "raw") for f in files)
    # the same file again is a duplicate there, not a second copy
    again = client.post(url + "/promote", json={"kb": "productivity"}, headers=ORIGIN).json()
    assert [f["status"] for f in again["files"]] == ["duplicate"] and again["commit"] is None


@pytest.mark.flag("drafts.capture", True)
def test_a_read_only_server_takes_no_draft(client, bases, monkeypatch):
    monkeypatch.setenv(kbconfig.READ_ONLY_ENV, "1")
    assert client.post(BASE, json={"title": "x"}, headers=ORIGIN).status_code == 405
    assert not (bases / ".drafts").exists()


def _draft_with_two_files(client):
    draft = _new(client, "Three articles")
    url = f"{BASE}/{draft['id']}"
    client.post(url + "/files", headers=ORIGIN, files=[("files", ("one.md", b"# One\n", "text/markdown")),
                                                       ("files", ("clip.mov", b"xx", "video/quicktime"))])
    return url


@pytest.mark.flag("drafts.capture", True)
@pytest.mark.flag("drafts.preview", False)
def test_preview_is_dark_without_its_flag(client, monkeypatch):
    from kb_distillery.services import ingest_ui
    monkeypatch.setattr(ingest_ui, "start_file", lambda *a, **k: pytest.fail("no job may start"))
    assert client.post(_draft_with_two_files(client) + "/preview", json={}, headers=ORIGIN).status_code == 404


@pytest.mark.flag("drafts.capture", True)
@pytest.mark.flag("drafts.preview", True)
def test_preview_starts_one_ingest_job_per_item_with_the_chosen_backend(client, bases, monkeypatch):
    from types import SimpleNamespace

    from kb_distillery.config import paths
    from kb_distillery.services import ingest_ui
    started = []

    def start_file(name, data, tier=None, collection=None, backend=None, root=None):
        ingest_ui.check_upload(name, data)                # the real refusal of a type ingest does not read
        started.append((name, tier, backend))
        return {"job_id": f"{len(started):08x}"}

    monkeypatch.setattr(ingest_ui, "start_file", start_file)
    monkeypatch.setattr(paths, "KB", SimpleNamespace(id="thesis", name="Thesis", root=str(bases / "thesis")))
    url = _draft_with_two_files(client)
    assert client.post(url + "/preview", json={"backend": "carrier-pigeon"}, headers=ORIGIN).status_code == 422
    assert client.post(url + "/preview", json={"tier": "enormous"}, headers=ORIGIN).status_code == 422
    assert started == []
    r = client.post(url + "/preview", json={"tier": "easy", "backend": "batch"}, headers=ORIGIN)
    assert r.status_code == 200, r.text
    out = r.json()
    assert started == [("one.md", "easy", "batch")]                       # the model call is the ingest job's, on that backend
    assert out["kb"] == "thesis" and [j["name"] for j in out["jobs"]] == ["one.md"]
    assert [x["name"] for x in out["refused"]] == ["clip.mov"]
    one = next(i for i in out["draft"]["items"] if i["name"] == "one.md")
    assert [(p["kb"], p["job_id"]) for p in one["previews"]] == [("thesis", "00000001")]


# ---------- fetching a page: the address is checked once and that address is the one connected to ----------

def _dns(monkeypatch, table):
    def getaddrinfo(host, port, *a, **k):
        if host not in table:
            raise OSError("unknown host")
        return [(2, 1, 6, "", (ip, port)) for ip in table[host]]
    monkeypatch.setattr(svc.socket, "getaddrinfo", getaddrinfo)


@pytest.mark.parametrize("ips", [["100.64.1.5"], ["::ffff:127.0.0.1"], ["93.184.216.34", "10.0.0.7"], ["169.254.169.254"],
                                 ["64:ff9b::a00:1"], ["2002:7f00:1::1"]])        # NAT64 and 6to4 carry an IPv4 address inside
def test_a_host_with_any_non_public_address_is_refused(monkeypatch, ips):
    _dns(monkeypatch, {"sneaky.example.org": ips})
    with pytest.raises(svc.DraftError) as e:
        svc.resolve_public("https://sneaky.example.org/x")
    assert e.value.status == 422


def test_the_fetch_connects_to_the_checked_address_and_checks_every_redirect(monkeypatch):
    _dns(monkeypatch, {"good.example.org": ["93.184.216.34"], "next.example.org": ["93.184.216.35"], "inside.example.org": ["127.0.0.1"]})
    hops = []

    def get(url, ip, deadline):
        hops.append((url, ip))
        if url.endswith("/start"):
            return 302, {"location": "https://next.example.org/page"}, b""
        if url.endswith("/to-inside"):
            return 301, {"location": "http://inside.example.org/admin"}, b""
        return 200, {"content-type": "text/html; charset=utf-8"}, b"<html><title> A  page </title></html>"

    monkeypatch.setattr(svc, "_get", get)
    got = svc.fetch_page("https://good.example.org/start")
    assert hops == [("https://good.example.org/start", "93.184.216.34"), ("https://next.example.org/page", "93.184.216.35")]
    assert got["title"] == "A page" and got["name"] == "a-page.html" and got["links"] == []
    hops.clear()
    with pytest.raises(svc.DraftError) as e:                 # a redirect into this machine is never followed
        svc.fetch_page("https://good.example.org/to-inside")
    assert e.value.status == 422 and len(hops) == 1


def test_what_a_fetched_page_may_be(monkeypatch):
    _dns(monkeypatch, {"good.example.org": ["93.184.216.34"]})
    answer = {}
    monkeypatch.setattr(svc, "_get", lambda url, ip, deadline: answer["v"])
    answer["v"] = (200, {"content-type": "application/octet-stream"}, b"%PDF-1.7 ...")
    assert svc.fetch_page("https://good.example.org/a/paper")["name"].endswith(".pdf")           # sniffed
    for status, headers, body, want in (
            (200, {"content-type": "image/png"}, b"x", 422),
            (200, {"content-type": "text/html"}, b"x" * (svc.MAX_PAGE_BYTES + 1), 413),
            (200, {"content-type": "text/html"}, b"", 502),
            (404, {"content-type": "text/html"}, b"gone", 502),
            (304, {"content-type": "text/html"}, b"not the page", 502),                           # not a 2xx: not the page
            (301, {"content-type": "text/html"}, b"moved, to nowhere", 502),
            (200, {"content-type": "text/html", "content-encoding": "br"}, b"packed", 502),       # a packing that is not read
            (200, {"content-type": "text/html", "content-encoding": "gzip"}, b"not gzip", 502),
            (200, {"content-type": "text/html", "content-encoding": "gzip"}, gzip.compress(b"<title>Half</title>" * 50)[:40], 502),
            (200, {"content-type": "text/html", "content-encoding": "gzip"}, gzip.compress(b"0" * (svc.MAX_PAGE_BYTES + 1)), 413),
            (302, {"location": "/again"}, b"", 502)):                                             # a loop of redirects
        answer["v"] = (status, headers, body)
        with pytest.raises(svc.DraftError) as e:
            svc.fetch_page("https://good.example.org/x")
        assert e.value.status == want
    answer["v"] = (200, {"content-type": "text/html", "content-encoding": "gzip"}, gzip.compress(b"<title>Packed</title>"))
    got = svc.fetch_page("https://good.example.org/x")                                            # gzip is unpacked
    assert got["title"] == "Packed" and got["data"] == b"<title>Packed</title>"
    answer["v"] = (200, {"content-type": "text/html", "content-encoding": "gzip"}, gzip.compress(b"<title>Two") + gzip.compress(b" parts</title>"))
    assert svc.fetch_page("https://good.example.org/x")["data"] == b"<title>Two parts</title>"    # several members in a row


def _serve(answer):
    """A one-connection server on this machine's loopback -> its port. `answer(conn)` runs once the request is in."""
    srv = socket.create_server(("127.0.0.1", 0))

    def run():
        with contextlib.suppress(OSError):
            conn, _ = srv.accept()
            with conn:
                conn.recv(65536)
                answer(conn)
        srv.close()

    threading.Thread(target=run, daemon=True).start()
    return srv.getsockname()[1]


def test_a_page_is_read_whole_and_never_past_the_cap(monkeypatch):
    monkeypatch.setattr(svc, "MAX_PAGE_BYTES", 1000)
    port = _serve(lambda c: c.sendall(b"HTTP/1.1 200 OK\r\nContent-Type: text/html\r\nContent-Length: 5\r\n\r\nhello"))
    status, headers, body = svc._get(f"http://page.example.org:{port}/a?b=1", "127.0.0.1", time.monotonic() + 20)
    assert (status, headers["content-type"], body) == (200, "text/html", b"hello")
    port = _serve(lambda c: c.sendall(b"HTTP/1.1 200 OK\r\n\r\n" + b"x" * 5000))
    assert len(svc._get(f"http://page.example.org:{port}/", "127.0.0.1", time.monotonic() + 20)[2]) == 1001
    port = _serve(lambda c: c.sendall(b"HTTP/1.1 200 OK\r\nContent-Length: 500\r\n\r\nhalf"))    # hangs up before the end
    with pytest.raises(http.client.IncompleteRead):
        svc._get(f"http://page.example.org:{port}/", "127.0.0.1", time.monotonic() + 20)


@pytest.mark.parametrize("head", [b"", b"HTTP/1.1 200 OK\r\nContent-Length: 100000\r\n\r\n"], ids=["headers", "body"])
def test_a_server_that_drips_cannot_hold_the_fetch_past_its_deadline(head):
    def drip(conn):                                   # a byte now and then, for 20 seconds: no single read times out
        conn.sendall(head)
        for _ in range(200):
            conn.sendall(b"x")
            time.sleep(0.1)

    port = _serve(drip)
    started = time.monotonic()
    with pytest.raises((OSError, http.client.HTTPException)):
        svc._get(f"http://slow.example.org:{port}/", "127.0.0.1", started + 0.5)
    assert time.monotonic() - started < 10


def test_odd_names_and_links_are_refused_or_skipped():
    with pytest.raises(svc.DraftError):
        svc._checked("abc\n", "draft")                                                             # no trailing newline
    assert len(svc.clean_name("paper." + "x" * 400)) <= 140                                       # the extension is capped
    links = svc.classify_links("Links:\n- broken http://[abc\n- Fine https://ok.example.org\n")
    assert [l["url"] for l in links] == ["https://ok.example.org"]                                # a broken link is skipped


@pytest.mark.flag("drafts.capture", True)
def test_an_app_on_a_read_only_knowledge_base_still_keeps_drafts(client, bases, monkeypatch):
    # `[kb] read_only` or an example (not KB_READ_ONLY=1): a draft is not in that knowledge base, so it is taken
    monkeypatch.setattr(kbconfig, "is_read_only", lambda root=None, examples=None: True)
    draft = _new(client)
    init_kb.create("locked", "Locked", "base", str(bases))
    client.post(f"{BASE}/{draft['id']}/files", headers=ORIGIN, files=[("files", ("a.md", b"# a\n", "text/markdown"))])
    r = client.post(f"{BASE}/{draft['id']}/promote", json={"kb": "locked"}, headers=ORIGIN)
    assert r.status_code == 409 and "read-only" in r.json()["detail"]                             # but never promoted into it


@pytest.mark.flag("drafts.capture", True)
def test_item_ids_are_never_reused(client):
    draft = _new(client)
    url = f"{BASE}/{draft['id']}"
    add = lambda name: client.post(url + "/files", headers=ORIGIN, files=[("files", (name, b"x", "text/markdown"))]).json()["draft"]["items"]
    first = add("a.md")[0]["id"]
    client.delete(f"{url}/items/{first}", headers=ORIGIN)
    second = add("b.md")[0]["id"]
    assert first.split("-")[0] == "i001" and second.split("-")[0] == "i002"

