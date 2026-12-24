"""One TLS setup for every ingest HTTP call (scrap, arXiv, Semantic Scholar).

Behind a TLS-inspecting corporate proxy Python's CA bundle lacks the proxy root and urllib fails
with CERTIFICATE_VERIFY_FAILED. Trust order: `truststore` (the OS trust store) → the macOS
keychain roots with VERIFY_X509_STRICT cleared (Python 3.13+ rejects common proxy certs with
"Missing Authority Key Identifier") → the default context. Chain and hostname checks stay on.
"""
import ipaddress
import socket
import ssl
import subprocess
import sys
import urllib.error
import urllib.request
from urllib.parse import urljoin, urlparse

MAC_KEYCHAINS = ["/Library/Keychains/System.keychain",
                 "/System/Library/Keychains/SystemRootCertificates.keychain"]
_CTX = None


def keychain_pem():
    """macOS system keychain roots as PEM text (what curl trusts); "" elsewhere or on failure."""
    if sys.platform != "darwin":
        return ""
    try:
        return subprocess.run(["security", "find-certificate", "-a", "-p", *MAC_KEYCHAINS],
                              capture_output=True, text=True, timeout=10).stdout or ""
    except (OSError, subprocess.SubprocessError):
        return ""


def _build_context():
    try:
        import truststore
        return truststore.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
    except Exception:           # not installed / unsupported platform
        pass
    ctx = ssl.create_default_context()
    pem = keychain_pem()
    if pem:
        try:
            ctx.load_verify_locations(cadata=pem)
            ctx.verify_flags &= ~getattr(ssl, "VERIFY_X509_STRICT", 0)
        except ssl.SSLError:
            pass
    return ctx


def ssl_context():
    global _CTX
    if _CTX is None:
        _CTX = _build_context()
    return _CTX


def opener():
    """A urllib opener whose HTTPS handler uses ssl_context()."""
    return urllib.request.build_opener(urllib.request.HTTPSHandler(context=ssl_context()))


def urlopen(req, timeout=None):
    """Drop-in for urllib.request.urlopen with the shared context."""
    return opener().open(req, timeout=timeout) if timeout is not None else opener().open(req)


def install():
    """Make plain `urllib.request.urlopen` (arxiv_meta's default opener, anything else in the
    process) use ssl_context(). Idempotent; called once from the ingest CLI."""
    ssl._create_default_https_context = ssl_context


# ---------- a page of the public web, at an address someone else chose ----------

MAX_REDIRECTS = 5
USER_AGENT = "kb-distillery-ingest/1.0"


class FetchRefused(ValueError):
    """An address that is not opened, or an answer that is not taken; `status` is the HTTP status that fits."""

    def __init__(self, status, message):
        super().__init__(message)
        self.status = status


def check_public_url(url) -> str:
    """The URL, or FetchRefused(422): http(s) only, a real host, no credentials, nothing on this machine or its network."""
    url = (url or "").strip() if isinstance(url, str) else ""
    try:
        p = urlparse(url)
        host = (p.hostname or "").lower().rstrip(".")
    except ValueError:
        raise FetchRefused(422, "that is not a web address") from None
    if p.scheme not in ("http", "https") or not host:
        raise FetchRefused(422, "paste a web address that starts with http:// or https://")
    if p.username or p.password:
        raise FetchRefused(422, "the address must not carry a user name or password")
    try:
        ip = ipaddress.ip_address(host)
    except ValueError:
        ip = None
    if (ip and _private(ip)) or \
            host == "localhost" or host.endswith((".localhost", ".local", ".internal", ".lan")) or "." not in host and not ip:
        raise FetchRefused(422, "that address points at this machine or its network; paste a public web address")
    return url


def _private(ip):
    return ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved or ip.is_unspecified or ip.is_multicast


def _resolve_public(host):
    """Every address `host` resolves to must be public (this also catches short forms such as 127.1, and DNS names
    that point inside); FetchRefused otherwise."""
    try:
        infos = socket.getaddrinfo(host, None, proto=socket.IPPROTO_TCP)
    except OSError:
        raise FetchRefused(502, "that address could not be found") from None
    for info in infos:
        ip = ipaddress.ip_address(info[4][0].split("%", 1)[0])
        if _private(ip) or (ip.version == 6 and ip.ipv4_mapped and _private(ip.ipv4_mapped)):
            raise FetchRefused(422, "that address points at this machine or its network; paste a public web address")


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def public_get(url, limit, timeout=60, cut=False):
    """(bytes, Content-Type, final URL) of a public URL: each redirect hop is checked again. A body over `limit` bytes is
    refused, or with `cut` read only that far."""
    opener = urllib.request.build_opener(urllib.request.HTTPSHandler(context=ssl_context()), _NoRedirect)
    for _ in range(MAX_REDIRECTS + 1):
        check_public_url(url)
        _resolve_public(urlparse(url).hostname)
        req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
        try:
            resp = opener.open(req, timeout=timeout)
        except urllib.error.HTTPError as e:
            if e.code in (301, 302, 303, 307, 308) and e.headers.get("Location"):
                url = urljoin(url, e.headers["Location"])
                continue
            raise
        with resp:
            data = resp.read(limit + 1)
            if len(data) > limit and not cut:
                raise FetchRefused(413, f"that address answers with more than {limit >> 20} MB")
            return data[:limit], resp.headers.get("Content-Type", "") or "", url
    raise FetchRefused(502, "that address redirects too many times")
