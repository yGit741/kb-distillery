"""Closest pages in OTHER knowledge bases, from the card vectors every knowledge base keeps (`.cache/vectors.sqlite`,
one unit vector per page from its title and description; see search/vectors.py). Graph math only: a neighbour is a
page to go and read, never a fact.

    python -m kb_distillery.search.near pages <slug> [-k 8] [--kb <id>] [--json]    closest pages in other kbs
    python -m kb_distillery.search.near status                                      which kbs have vectors

A near file (what GET /api/graph/near returns, flag `graph.all-kbs`; computed when asked, never written):

    {"kb": id, "model": str, "k": 10, "floor": 0.65,
     "kbs":   {other id: {"name": str, "owner": str}},
     "pages": {slug: [{"kb": other id, "slug": str, "title": str, "type": str, "sim": 0.871}, ...]}}   best first

Only stores made with the same model compare; a knowledge base with another model (or no store) is left out. This is
the per-page side of `kb_distillery.graph.cross_kb`, which joins the knowledge bases that share one canvas.
"""
import argparse
import json
import os
import re
import sys

import numpy as np

from kb_distillery.config import kb as kbconfig
from kb_distillery.search import vectors

K = 10              # hits kept per page
FLOOR = 0.65        # cosine below this is not a neighbour
VECTORS_REL = os.path.join(".cache", "vectors.sqlite")
CARDS_REL = os.path.join(".cache", "qmd-cards")
_TYPE = re.compile(r"^type:\s*[\"']?([^\"'\n#]+?)[\"']?\s*$", re.M)
_NAME = re.compile(r'^name\s*=\s*"((?:[^"\\]|\\.)*)"', re.M)
_cache: dict = {}


def _read(path, limit=4000):
    try:
        with open(path, encoding="utf-8", errors="replace") as fh:
            return fh.read(limit)
    except OSError:
        return ""


def _title(root, slug):
    first = _read(os.path.join(root, CARDS_REL, slug + ".md"), 400).split("\n", 1)[0]
    return first.lstrip("# ").strip() or slug


def _type(root, slug):
    text = _read(os.path.join(root, "wiki", slug + ".md"), 1500)
    end = text.find("\n---", 3)
    m = _TYPE.search(text[:end] if text.startswith("---") and end > 0 else "")
    return m.group(1).strip().lower() if m else ""


def kb_info(kb_id, root):
    """{"name"} of a knowledge base: its kb.toml name, else its id."""
    name = _NAME.search(_read(os.path.join(root, kbconfig.CONFIG_NAME)))
    if not name:
        return {"name": kb_id}
    try:
        return {"name": json.loads(f'"{name.group(1)}"')}
    except ValueError:                 # a TOML escape JSON does not know: the name as written
        return {"name": name.group(1)}


def roots():
    """id -> folder of every knowledge base that has a vector store."""
    try:
        found = kbconfig.discover()
    except kbconfig.KbConfigError:
        return {}
    return {i: r for i, r in found.items() if os.path.isfile(os.path.join(r, VECTORS_REL))}


def stores(known=None):
    """id -> (folder, Vectors), cached until a store file changes."""
    known = roots() if known is None else known
    stamp = tuple(sorted((i, os.path.getmtime(os.path.join(r, VECTORS_REL))) for i, r in known.items()))
    if _cache.get("stamp") != stamp:
        out = {}
        for i, r in known.items():
            try:
                v = vectors.load(os.path.join(r, VECTORS_REL))
            except (ValueError, OSError):
                continue
            if v is not None and len(v):
                out[i] = (r, v)
        _cache.update(stamp=stamp, stores=out, files={})
    return _cache["stores"]


BLOCK = 512


def _comparable(kb_id, all_stores):
    """(id, folder, Vectors) of the other knowledge bases whose vectors compare with `kb_id`'s (same model and width)."""
    _root, mine = all_stores[kb_id]
    return [(i, r, v) for i, (r, v) in sorted(all_stores.items())
            if i != kb_id and v.model == mine.model and v.m.shape[1] == mine.m.shape[1]]


def neighbour_kbs(kb_id, known=None):
    """{id: {"name"}} of the knowledge bases whose pages can be neighbours of `kb_id`'s, or None when it has no
    vectors. Cheap: no similarity is computed (the chat's checkbox asks this)."""
    all_stores = stores(known)
    if kb_id not in all_stores:
        return None
    return {i: kb_info(i, r) for i, r, _v in _comparable(kb_id, all_stores)}


def near_file(kb_id, k=K, floor=FLOOR, known=None):
    """The near file of `kb_id` (module docstring), or None when it has no vectors."""
    all_stores = stores(known)
    if kb_id not in all_stores:
        return None
    key = (kb_id, k, floor)
    files = _cache.setdefault("files", {})
    if key in files:
        return files[key]
    _root, mine = all_stores[kb_id]
    others = _comparable(kb_id, all_stores)
    out = {"kb": kb_id, "model": mine.model, "k": k, "floor": floor, "kbs": {}, "pages": {}}
    if others:
        owner = np.concatenate([np.full(len(v), n) for n, (_i, _r, v) in enumerate(others)])
        local = np.concatenate([np.arange(len(v)) for _i, _r, v in others])
        theirs = np.concatenate([v.m for _i, _r, v in others]).T
        take = min(k, theirs.shape[1])
        meta = {}
        for row, slug in enumerate(mine.slugs):
            if row % BLOCK == 0:            # row blocks, top k by partition: never the whole product at once
                sims = mine.m[row:row + BLOCK] @ theirs
                part = np.argpartition(-sims, take - 1, axis=1)[:, :take]
                order = np.take_along_axis(sims, part, axis=1).argsort(axis=1)[:, ::-1]
                top = np.take_along_axis(part, order, axis=1)
            r = row % BLOCK
            hits = []
            for col in top[r]:
                sim = float(sims[r, col])
                if sim < floor:
                    break
                other_id, other_root, v = others[owner[col]]
                other_slug = v.slugs[local[col]]
                m = meta.get((other_id, other_slug))
                if m is None:
                    m = meta[(other_id, other_slug)] = (_title(other_root, other_slug), _type(other_root, other_slug))
                hits.append({"kb": other_id, "slug": other_slug, "title": m[0], "type": m[1], "sim": round(sim, 3)})
                if other_id not in out["kbs"]:
                    out["kbs"][other_id] = kb_info(other_id, other_root)
            if hits:
                out["pages"][slug] = hits
    files[key] = out
    return out


def page_path(kb_id, slug, known=None):
    """The wiki file of a page of another knowledge base (for the chat agent's Read), or None."""
    root = (roots() if known is None else known).get(kb_id)
    path = os.path.join(root, "wiki", slug + ".md") if root else ""
    return path if path and os.path.isfile(path) else None


def active_id():
    from kb_distillery.config import paths
    return paths.KB.id if paths.KB else ""


def main(argv=None):
    ap = argparse.ArgumentParser(prog="near", description="Closest pages in other knowledge bases (card vectors).")
    sub = ap.add_subparsers(dest="cmd", required=True)
    p = sub.add_parser("pages", help="the pages of other knowledge bases closest to <slug> (several slugs: each)")
    p.add_argument("slug", nargs="+")
    p.add_argument("-k", type=int, default=8)
    p.add_argument("--kb", help="the knowledge base the slugs are in (default: the active one)")
    p.add_argument("--json", action="store_true")
    sub.add_parser("status", help="the knowledge bases that have vectors")
    args = ap.parse_args(argv)

    if args.cmd == "status":
        found = stores()
        for i, (_r, v) in sorted(found.items()):
            print(f"{i:<44} {len(v):>5} pages  {v.model}")
        if not found:
            print("no knowledge base has page vectors: run `pixi run vectors-build`")
        return 0 if found else 1
    kb_id = args.kb or active_id()
    data = near_file(kb_id, k=max(args.k, 1), floor=0.0)
    if data is None:
        print(f"{kb_id or 'the knowledge base'} has no page vectors: run `pixi run vectors-build`", file=sys.stderr)
        return 1
    rows = {s: data["pages"].get(s.removesuffix(".md"), [])[:args.k] for s in args.slug}
    if args.json:
        print(json.dumps(rows, indent=1, ensure_ascii=False))
        return 0
    known = roots()
    for slug, hits in rows.items():
        print(f"{slug}: {len(hits)} closest pages in other knowledge bases")
        for h in hits:
            name = data["kbs"].get(h["kb"], {}).get("name", h["kb"])
            print(f"  {h['sim']:.2f}  {h['title']}  [{name}]  kb={h['kb']} slug={h['slug']}  {page_path(h['kb'], h['slug'], known) or ''}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
