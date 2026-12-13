"""Flag `kb.multi`: GET /api/kb/kits, POST /api/kb (a new, empty knowledge base) and POST /api/kb/switch (the
server restarts itself on another one). Off: all three are 404 and nothing is made."""
import os
import subprocess
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

from kb_distillery.config import kb as kbconfig
from kb_distillery.config import paths
from kb_distillery.server import relaunch
from kb_distillery.server.app import create_app

ORIGIN = {"Origin": "http://127.0.0.1:8765"}


def _kb(bases, kb_id):
    root = os.path.join(bases, kb_id)
    os.makedirs(root)
    with open(os.path.join(root, "kb.toml"), "w", encoding="utf-8") as f:
        f.write(f'[kb]\nid = "{kb_id}"\nname = "{kb_id.title()}"\nschema_version = "1.5"\n')
    os.makedirs(os.path.join(root, "wiki"))


@pytest.fixture
def bases(monkeypatch, tmp_path):
    out = tmp_path / "kbs"
    monkeypatch.setenv("KB_BASES_DIR", str(out))
    for k in ("KB", "KB_ROOT", kbconfig.READ_ONLY_ENV):
        monkeypatch.delenv(k, raising=False)
    _kb(str(out), "alpha")
    _kb(str(out), "beta")
    monkeypatch.setattr(relaunch, "_bound", None)
    monkeypatch.setattr(relaunch, "_pending", None)
    return out


@pytest.fixture
def restarts(monkeypatch):
    """The server's address is known and a restart is recorded instead of replacing the test process."""
    seen = []
    monkeypatch.setattr(relaunch, "_bound", ("127.0.0.1", 8765))
    monkeypatch.setattr(relaunch, "_exec", seen.append)
    monkeypatch.setattr(relaunch, "DELAY", 0)
    return seen


@pytest.mark.flag("kb.multi", False)
def test_off_serves_nothing(bases, restarts):
    with TestClient(create_app()) as c:
        assert c.get("/api/kb/kits").status_code == 404
        assert c.post("/api/kb", json={"id": "gamma", "name": "Gamma"}, headers=ORIGIN).status_code == 404
        assert c.post("/api/kb/switch", json={"id": "beta"}, headers=ORIGIN).status_code == 404
    assert not (bases / "gamma").exists()
    assert relaunch._pending is None and restarts == []


@pytest.mark.flag("kb.multi", True)
def test_kits_lists_base_first(bases):
    with TestClient(create_app()) as c:
        kits = c.get("/api/kb/kits").json()["kits"]
    assert kits[0]["id"] == "base" and kits[0]["description"]
    assert len({k["id"] for k in kits}) == len(kits)


@pytest.mark.flag("kb.multi", True)
def test_create_makes_a_folder_with_its_own_repo(bases):
    with TestClient(create_app()) as c:
        r = c.post("/api/kb", json={"id": "productivity", "name": "Productivity", "kit": "base"}, headers=ORIGIN)
        assert r.status_code == 200, r.text
        row = {k["id"]: k for k in r.json()["kbs"]}["productivity"]
        assert row["name"] == "Productivity" and row["git"]["repo"] and not row["error"]
        root = bases / "productivity"
        assert (root / "kb.toml").is_file() and (root / "raw" / "inbox").is_dir()
        log = subprocess.run(["git", "-C", str(root), "log", "--oneline"], capture_output=True, text=True, check=True)
        assert len(log.stdout.splitlines()) == 1
        # the others are untouched: a knowledge base is its own folder
        assert sorted(os.listdir(bases / "alpha")) == ["kb.toml", "wiki"]
        assert c.post("/api/kb", json={"id": "productivity"}, headers=ORIGIN).status_code == 409


@pytest.mark.flag("kb.multi", True)
@pytest.mark.parametrize("body", [{"id": "Bad Id"}, {"id": ""}, {"id": "ok-id", "kit": "no-such-kit"}])
def test_create_refuses_bad_input(bases, body):
    with TestClient(create_app()) as c:
        assert c.post("/api/kb", json=body, headers=ORIGIN).status_code == 422
    assert sorted(p.name for p in bases.iterdir() if not p.name.startswith(".")) == ["alpha", "beta"]


@pytest.mark.flag("kb.multi", True)
def test_switch_restarts_on_the_same_address(bases, restarts):
    with TestClient(create_app()) as c:
        r = c.post("/api/kb/switch", json={"id": "beta"}, headers=ORIGIN)
        assert r.status_code == 200, r.text
        assert r.json()["to"] == "beta" and r.json()["name"] == "Beta"
        relaunch._pending.join(5)
        assert len(restarts) == 1
        argv = restarts[0]
        assert argv[1:3] == ["-m", "kb_distillery.server"]
        assert argv[argv.index("--kb") + 1] == "beta" and argv[argv.index("--port") + 1] == "8765"
        assert "--no-open" in argv and "--no-build" in argv


@pytest.mark.flag("kb.multi", True)
def test_switch_refusals(bases, restarts, monkeypatch):
    from kb_distillery.ops import core as ops
    with TestClient(create_app()) as c:
        assert c.post("/api/kb/switch", json={"id": "nope"}, headers=ORIGIN).status_code == 404
        monkeypatch.setattr(paths, "KB", SimpleNamespace(id="alpha", name="Alpha", root=str(bases / "alpha")))
        assert c.post("/api/kb/switch", json={"id": "alpha"}, headers=ORIGIN).status_code == 409      # already here
        monkeypatch.setattr(ops, "current_session", lambda root=None: {"op": "refine", "target": "x"})
        r = c.post("/api/kb/switch", json={"id": "beta"}, headers=ORIGIN)
        assert r.status_code == 409 and "edit session" in r.json()["detail"]
    assert restarts == [] and relaunch._pending is None


@pytest.mark.flag("kb.multi", True)
def test_a_server_that_does_not_know_its_address_cannot_restart(bases):
    with TestClient(create_app()) as c:
        r = c.post("/api/kb/switch", json={"id": "beta"}, headers=ORIGIN)
    assert r.status_code == 409 and "distill launch --kb beta" in r.json()["detail"]


@pytest.mark.flag("kb.multi", True)
def test_a_read_only_server_refuses_both(bases, restarts, monkeypatch):
    monkeypatch.setenv(kbconfig.READ_ONLY_ENV, "1")
    with TestClient(create_app()) as c:
        assert c.post("/api/kb", json={"id": "gamma"}, headers=ORIGIN).status_code == 405
        assert c.post("/api/kb/switch", json={"id": "beta"}, headers=ORIGIN).status_code == 405
    assert not (bases / "gamma").exists() and restarts == []


@pytest.mark.flag("kb.multi", True)
def test_a_running_ingest_job_holds_the_switch(bases, restarts, monkeypatch):
    from kb_distillery.services import ingest_ui
    monkeypatch.setattr(ingest_ui, "listing", lambda root=None, limit=50: [{"id": "0000aaaa", "status": "running"}])
    with TestClient(create_app()) as c:
        r = c.post("/api/kb/switch", json={"id": "beta"}, headers=ORIGIN)
    assert r.status_code == 409 and "ingest job is still running" in r.json()["detail"]
    assert restarts == []


@pytest.mark.flag("kb.multi", True)
def test_an_app_on_a_read_only_example_can_still_make_a_knowledge_base_and_leave(bases, restarts, monkeypatch):
    # `[kb] read_only` or an example kb (not KB_READ_ONLY=1): every other write is 403, these two write nothing into it
    monkeypatch.setattr(kbconfig, "is_read_only", lambda root=None, examples=None: True)
    with TestClient(create_app()) as c:
        assert c.put("/api/kb/beta/star", json={"starred": True}, headers=ORIGIN).status_code == 403
        assert c.post("/api/kb", json={"id": "gamma", "name": "Gamma"}, headers=ORIGIN).status_code == 200
        assert c.post("/api/kb/switch", json={"id": "beta"}, headers=ORIGIN).status_code == 200
    assert (bases / "gamma" / "kb.toml").is_file()


@pytest.mark.flag("kb.multi", True)
def test_a_name_must_be_one_short_line(bases):
    with TestClient(create_app()) as c:
        assert c.post("/api/kb", json={"id": "gamma", "name": "two\nlines"}, headers=ORIGIN).status_code == 422
        assert c.post("/api/kb", json={"id": "gamma", "name": "x" * 81}, headers=ORIGIN).status_code == 422
    assert not (bases / "gamma").exists()


def test_the_next_process_forgets_the_old_knowledge_base_only():
    env = relaunch.next_env({"KB_ROOT": "/old", "KB": "old", "KB_READ_ONLY": "1", "KB_BASES_DIR": "/b", "PATH": "/bin"})
    assert env == {"KB_READ_ONLY": "1", "KB_BASES_DIR": "/b", "PATH": "/bin"}


def test_a_failed_exec_is_logged_and_leaves_the_server_running(monkeypatch, capsys):
    def refuse(*_a):
        raise OSError("exec format error")

    monkeypatch.setattr(relaunch.os, "execve", refuse)
    monkeypatch.setattr(relaunch, "_pending", object())
    relaunch._exec(["/nonexistent/python", "-m", "kb_distillery.server", "--kb", "beta"])      # does not raise
    assert relaunch._pending is None                                                           # a later switch may try again
    assert "could not restart (exec format error)" in capsys.readouterr().err


def test_windows_cannot_restart_in_place(restarts, monkeypatch):
    monkeypatch.setattr(relaunch.os, "name", "nt")
    with pytest.raises(relaunch.RelaunchError):
        relaunch.argv_for("beta")


def test_one_restart_at_a_time(restarts, monkeypatch):
    monkeypatch.setattr(relaunch, "_pending", None)
    relaunch.schedule("beta", delay=30)
    try:
        with pytest.raises(relaunch.RelaunchError):
            relaunch.schedule("alpha", delay=30)
    finally:
        relaunch._pending.cancel()
    assert restarts == []


# --- a new knowledge base with its sources (POST /api/kb/new), held until the app runs on it -------------------------
@pytest.mark.flag("kb.multi", False)
def test_new_with_sources_off_serves_nothing(bases):
    with TestClient(create_app()) as c:
        r = c.post("/api/kb/new", data={"id": "gamma"}, files=[("files", ("a.md", b"# A\n"))], headers=ORIGIN)
        assert r.status_code == 404
        assert c.get("/api/kb/staged").status_code == 404
        assert c.post("/api/kb/staged/ingest", headers=ORIGIN).status_code == 404
    assert not (bases / "gamma").exists() and not (bases / ".staged").exists()


@pytest.mark.flag("kb.multi", True)
def test_new_holds_dropped_files_outside_the_kb(bases):
    files = [("files", ("paper.pdf", b"%PDF-1.4 x")), ("files", ("notes.md", b"# Notes\n")),
             ("files", ("photo.png", b"\x89PNG")), ("files", ("empty.txt", b"")), ("files", ("../escape.md", b"# E\n"))]
    with TestClient(create_app()) as c:
        r = c.post("/api/kb/new", data={"id": "gamma", "name": "Gamma"}, files=files, headers=ORIGIN)
    assert r.status_code == 200, r.text
    out = r.json()
    assert out["id"] == "gamma" and out["name"] == "Gamma"
    assert sorted(out["staged"]) == ["escape.md", "notes.md", "paper.pdf"]
    assert {s["name"] for s in out["skipped"]} == {"photo.png", "empty.txt"}
    held = bases / ".staged" / "gamma"
    assert sorted(os.listdir(held)) == ["escape.md", "notes.md", "paper.pdf"]
    assert (bases / "gamma" / "kb.toml").is_file()
    assert not (bases / "escape.md").exists()
    assert "gamma" in kbconfig.discover() and ".staged" not in kbconfig.discover()


@pytest.mark.flag("kb.multi", True)
def test_new_from_a_folder_takes_its_raw_and_refuses_an_empty_one(bases, tmp_path, monkeypatch):
    monkeypatch.setenv("HOME", str(tmp_path))
    src = tmp_path / "project"
    (src / "raw" / "deep").mkdir(parents=True)
    (src / "raw" / "a.md").write_text("# A\n")
    (src / "raw" / "deep" / "b.html").write_text("<p>b</p>")
    (src / "raw" / ".hidden.md").write_text("# H\n")
    (src / "outside.md").write_text("# not in raw\n")
    (tmp_path / "nothing").mkdir()
    with TestClient(create_app()) as c:
        bad = c.post("/api/kb/new", json={"id": "delta", "folder": str(tmp_path / "nothing")}, headers=ORIGIN)
        assert bad.status_code == 422 and not (bases / "delta").exists()      # refused before anything is made
        r = c.post("/api/kb/new", json={"id": "delta", "folder": str(src)}, headers=ORIGIN)
    assert r.status_code == 200, r.text
    assert sorted(r.json()["staged"]) == ["a.md", "b.html"] and r.json()["source"] == str(src.resolve())
    assert (src / "raw" / "a.md").is_file()       # copied, never moved


@pytest.mark.flag("kb.multi", True)
def test_staged_sources_are_ingested_once_the_app_runs_on_the_kb(bases, monkeypatch):
    from kb_distillery.services import ingest_ui
    started = []

    def fake_start(name, data, **_):
        if name == "bad.md":
            raise ingest_ui.IngestError(415, "nope")
        started.append((name, data))
        return {"job_id": f"job-{name}"}

    monkeypatch.setattr(ingest_ui, "start_file", fake_start)
    with TestClient(create_app()) as c:
        files = [("files", ("good.md", b"# G\n")), ("files", ("bad.md", b"# B\n"))]
        assert c.post("/api/kb/new", data={"id": "gamma"}, files=files, headers=ORIGIN).status_code == 200
        monkeypatch.setattr(paths, "KB", SimpleNamespace(id="gamma", name="Gamma", root=str(bases / "gamma")))
        assert c.get("/api/kb/staged").json() == {"kb": "gamma", "files": ["bad.md", "good.md"]}
        r = c.post("/api/kb/staged/ingest", headers=ORIGIN)
        assert r.status_code == 200, r.text
        assert r.json()["jobs"] == [{"name": "good.md", "job_id": "job-good.md"}]
        assert r.json()["failed"] == [{"name": "bad.md", "error": "nope"}]
        assert started == [("good.md", b"# G\n")]
        assert c.get("/api/kb/staged").json()["files"] == ["bad.md"]      # a refused source stays held


@pytest.mark.flag("kb.multi", True)
def test_new_refuses_a_folder_outside_home_and_home_itself(bases, tmp_path, monkeypatch):
    home = tmp_path / "home"
    home.mkdir()
    (home / "a.md").write_text("# A\n")
    (tmp_path / "elsewhere").mkdir()
    (tmp_path / "elsewhere" / "b.md").write_text("# B\n")
    monkeypatch.setenv("HOME", str(home))
    with TestClient(create_app()) as c:
        for folder in (str(home), str(tmp_path / "elsewhere"), "/"):
            r = c.post("/api/kb/new", json={"id": "eps", "folder": folder}, headers=ORIGIN)
            assert r.status_code == 422 and "home folder" in r.json()["detail"], folder
    assert not (bases / "eps").exists()


@pytest.mark.flag("kb.multi", True)
def test_a_stale_held_set_is_replaced_and_a_failed_hold_leaves_nothing(bases, monkeypatch):
    from kb_distillery.services import kb_staged
    old = bases / ".staged" / "gamma"
    old.mkdir(parents=True)
    (old / "old.md").write_text("# old\n")
    with TestClient(create_app()) as c:
        r = c.post("/api/kb/new", data={"id": "gamma"}, files=[("files", ("new.md", b"# N\n"))], headers=ORIGIN)
        assert r.status_code == 200 and sorted(os.listdir(old)) == ["new.md"]

        def broken(kb_id, files):
            raise OSError("disk full")
        monkeypatch.setattr(kb_staged, "hold_files", broken)
        r = c.post("/api/kb/new", data={"id": "zeta"}, files=[("files", ("a.md", b"# A\n"))], headers=ORIGIN)
        assert r.status_code == 422 and "nothing was created" in r.json()["detail"]
    assert not (bases / "zeta").exists() and not (bases / ".staged" / "zeta").exists()
