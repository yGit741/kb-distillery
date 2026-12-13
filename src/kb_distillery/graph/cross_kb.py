"""Nearness between knowledge bases (runtime flag `graph.all-kbs`).

When several knowledge bases are on one canvas (`GET /api/graph?kb=a,b`), each pair of them gets `near-kb`
relations: a page of one and the page of the other whose card vectors are closest, when the cosine is at or above
`NEAR_MIN`. The vectors are the ones each knowledge base already keeps (`<kb>/.cache/vectors.sqlite`, built locally
by `pixi run vectors-build`): no model is called here and nothing is written. The relations are computed for the
view only. They are never stored in a page, so each knowledge base stays its own repo and removing one leaves no
dangling link in another.

Two stores compare only when the same model made them and they have the same width; a pair that does not compare,
or a knowledge base with no store, is reported in `skipped` and gets no relation.
"""
from __future__ import annotations

import hashlib
import os

from kb_distillery.graph import relations

FLAG = "graph.all-kbs"
NEAR_KB = "near-kb"
NEAR_K = 2               # each page's closest pages in the other knowledge base …
NEAR_MIN = 0.78          # … at or above this cosine
NEAR_LIMIT = 300         # per pair of knowledge bases, the strongest first: a view, not a census


def _usable(view, slugs):
    """(Vectors, [row index], [slug]) of the pages of `view` that are on the canvas and have a finite vector, or None."""
    import numpy as np

    v = relations._vectors(view.root)
    if v is None or not len(v):
        return None
    keep = [i for i, s in enumerate(v.slugs) if s in slugs and np.all(np.isfinite(v.m[i]))]
    return (v, keep, [v.slugs[i] for i in keep]) if keep else None


_NEAR_CACHE = {}         # one entry: (stores and their mtimes, pages drawn, k, min, limit) -> (edges, skipped)


def near_edges(views, pages_of, k=NEAR_K, min_cos=NEAR_MIN, limit=NEAR_LIMIT):
    """`views`: the knowledge bases on the canvas (each with `id`, `name`, `root`); `pages_of`: {kb id: set of slugs
    drawn}. -> (edges, skipped): edges are relation rows with ids `<kb>:<slug>`, kind `near-kb`, origin `computed`;
    skipped is [{"kbs": [a, b], "reason": ...}]. The last answer is kept while the stores and the pages are the same,
    so a canvas asked for again costs no matrix product."""
    key = (tuple((v.id, v.name, v.root, _mtime(v.root), frozenset(pages_of.get(v.id, ()))) for v in views), k, min_cos, limit)
    if _NEAR_CACHE.get("key") == key:
        edges, skipped = _NEAR_CACHE["value"]
        return [dict(e) for e in edges], [dict(s) for s in skipped]
    edges, skipped = _near_edges(views, pages_of, k, min_cos, limit)
    _NEAR_CACHE.update(key=key, value=(edges, skipped))
    return [dict(e) for e in edges], [dict(s) for s in skipped]


def _mtime(root):
    try:
        return os.stat(os.path.join(root, ".cache", "vectors.sqlite")).st_mtime_ns
    except OSError:
        return 0


def _near_edges(views, pages_of, k, min_cos, limit):
    import numpy as np

    stores, skipped = {}, []
    for view in views:
        got = _usable(view, pages_of.get(view.id, set()))
        if got is None:
            skipped.append({"kbs": [view.id], "reason": "no usable vectors for its pages (pixi run vectors-build)"})
        else:
            stores[view.id] = got
    edges = []
    order = [v for v in views if v.id in stores]
    for i, a in enumerate(order):
        for b in order[i + 1:]:
            va, keep_a, slugs_a = stores[a.id]
            vb, keep_b, slugs_b = stores[b.id]
            if va.model != vb.model or va.m.shape[1] != vb.m.shape[1]:
                skipped.append({"kbs": [a.id, b.id], "reason": "their vectors come from different models"})
                continue
            ma, mb = va.m[keep_a].astype(np.float32), vb.m[keep_b].astype(np.float32)
            best = {}
            for start in range(0, len(slugs_a), 512):          # row blocks: never the whole product at once
                with np.errstate(all="ignore"):
                    block = np.nan_to_num(ma[start:start + 512] @ mb.T, nan=-1.0, posinf=-1.0, neginf=-1.0)
                kk = min(k, block.shape[1])
                top = np.argpartition(-block, kk - 1, axis=1)[:, :kk] if kk > 0 else np.zeros((block.shape[0], 0), int)
                for r, row in enumerate(top):
                    for j in row:
                        c = float(block[r, j])
                        if c >= min_cos:
                            best[(slugs_a[start + r], slugs_b[int(j)])] = round(c, 3)
            strongest = sorted(best.items(), key=lambda kv: (-kv[1], kv[0]))[:limit]
            edges += [{"source": f"{a.id}:{sa}", "target": f"{b.id}:{sb}", "kind": NEAR_KB, "origin": relations.COMPUTED,
                       "note": f"cosine {c:.2f} between {a.name} and {b.name}", "weight": c}
                      for (sa, sb), c in strongest]
    return edges, skipped


def add_to(snapshot: dict, views) -> dict:
    """The merged snapshot of `views` with the `near-kb` relations added and `cross_kb` saying what was compared.
    Unchanged when fewer than two knowledge bases are shown. The caller checks the flag (`FLAG`)."""
    if len(views) < 2:
        return snapshot
    pages_of = {}
    for n in snapshot.get("nodes", []):
        kb_id, _, slug = str(n.get("id", "")).partition(":")
        if slug:
            pages_of.setdefault(kb_id, set()).add(slug)
    edges, skipped = near_edges(views, pages_of)
    out = dict(snapshot)
    out["relations"] = list(snapshot.get("relations") or []) + edges
    # the etag follows what was added: the relations, what was skipped and the settings that chose them
    mark = "|".join(f"{e['source']}>{e['target']}:{e['weight']}" for e in edges)
    left = "|".join(f"{','.join(x['kbs'])}:{x['reason']}" for x in skipped)
    out["etag"] = hashlib.sha1(f"{snapshot.get('etag', '')}|{NEAR_K}|{NEAR_MIN}|{NEAR_LIMIT}|{mark}|{left}".encode()).hexdigest()[:16]
    out["cross_kb"] = {"kind": NEAR_KB, "relations": len(edges), "min_cosine": NEAR_MIN, "skipped": skipped}
    return out
