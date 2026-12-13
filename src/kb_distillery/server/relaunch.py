"""Restart this server on another knowledge base, on the same host and port.

The folder, the types and every path of the knowledge base are resolved when the process starts
(`kb_distillery.config.paths`), so working in another one takes a new process. `schedule(kb_id)` replaces this
process with a fresh server (`os.execv`: same pid, same terminal or log) shortly after the response has left;
the browser then asks `/api/kb` until it names the new id. Only a server started by `python -m
kb_distillery.server` knows its host and port (`configure`); anything else (a test client, another ASGI host)
answers `RelaunchError`.
"""
import os
import sys
import threading

DELAY = 0.4          # seconds between the answer and the restart: the response must reach the browser first

_bound: tuple[str, int] | None = None
_pending: threading.Timer | None = None
_lock = threading.Lock()


class RelaunchError(Exception):
    """The server cannot restart itself; the message says why."""


def configure(host: str, port: int) -> None:
    """Called once by the server's `main`: the address the next process must bind again."""
    global _bound
    _bound = (host, port)


def argv_for(kb_id: str) -> list[str]:
    if os.name == "nt":            # no exec-in-place there: the old process would keep the port
        raise RelaunchError("this server cannot restart itself on Windows: relaunch it with `distill launch --kb " + kb_id + "`")
    if _bound is None:
        raise RelaunchError("this server cannot restart itself: relaunch it with `distill launch --kb " + kb_id + "`")
    host, port = _bound
    # --no-build: the app this process serves is the one to keep; --no-open: the tab is already open
    return [sys.executable, "-m", "kb_distillery.server", "--kb", kb_id, "--host", host, "--port", str(port),
            "--no-open", "--no-build"]


DROPPED_ENV = ("KB_ROOT", "KB")      # each would pin the next process to the old knowledge base (KB_ROOT wins over --kb)


def next_env(environ=None) -> dict[str, str]:
    """The environment of the next process: this one's, minus what names the old knowledge base. Kept on purpose:
    KB_READ_ONLY and KB_AUTH (the server stays as locked down as it was), KB_BASES_DIR / KB_DISTILLERY_HOME (the same
    set of knowledge bases) and everything about the LLM backends."""
    environ = os.environ if environ is None else environ
    return {k: v for k, v in environ.items() if k not in DROPPED_ENV}


def _exec(argv: list[str]) -> None:
    """Replace this process. When the exec itself fails this server goes on serving the knowledge base it has: the
    reason goes to its log and a later switch may try again (the page says the switch did not happen)."""
    global _pending
    sys.stdout.flush()
    sys.stderr.flush()
    try:
        os.execve(argv[0], argv, next_env())
    except OSError as e:
        print(f"relaunch: the server could not restart ({e}); it still serves the same knowledge base",
              file=sys.stderr, flush=True)
        with _lock:
            _pending = None


def schedule(kb_id: str, delay: float | None = None) -> list[str]:
    """Restart on `kb_id` after `delay` seconds (default `DELAY`) -> the command line of the next process. One
    restart at a time."""
    global _pending
    argv = argv_for(kb_id)
    with _lock:
        if _pending is not None and _pending.is_alive():
            raise RelaunchError("the server is already restarting")
        _pending = threading.Timer(DELAY if delay is None else delay, _exec, args=(argv,))
        _pending.daemon = True
        _pending.start()
    return argv
