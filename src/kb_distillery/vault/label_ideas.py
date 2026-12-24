"""Label ideas of a review kb: `meta/label-ideas.jsonl`.

While a paper is digested the model may set aside a few labels that would be useful for coloring or filtering the graph
and that no field of the page holds yet ("modality: speech"). They are ideas for the owner to choose from later: no
page, graph or lint rule reads them. One JSON object per line, sorted, `{"review", "group", "label", "why"}`; digesting a
review again replaces its lines.
"""
import json
import os

from kb_distillery.vault.concepts import name_key

REL = "meta/label-ideas.jsonl"
MAX_IDEAS = 3                                 # per review
MAX_WORDS = 4                                 # of a label, and of a group
MAX_SHOWN = 120                               # labels the next digest is shown
COVERED = {name_key(x) for x in ("type", "area", "topic", "year", "date", "organization", "organisation", "affiliation", "person",
                                 "author", "reviewer", "review")}


def load(root):
    """The rows of the file; a line that does not read is left out (the file is only a list of ideas)."""
    rows, path = [], os.path.join(root, REL)
    if os.path.isfile(path):
        with open(path, encoding="utf-8") as f:
            for line in f:
                try:
                    row = json.loads(line)
                except ValueError:
                    continue
                if isinstance(row, dict) and all(isinstance(row.get(k), str) for k in ("review", "group", "label")):
                    rows.append(row)
    return rows


def dump(rows):
    rows = sorted(rows, key=lambda r: (r["review"], r["group"], r["label"]))
    return "".join(json.dumps({k: r.get(k) or "" for k in ("review", "group", "label", "why")}, ensure_ascii=False) + "\n" for r in rows)


def replaced(rows, review, ideas):
    """The rows with those of `review` replaced by `ideas`."""
    return [r for r in rows if r["review"] != review] + [{**x, "review": review} for x in ideas]


def counts(rows):
    """{group: {label: [review, ...]}}, the groups and labels most reviews have first."""
    out = {}
    for r in rows:
        out.setdefault(r["group"], {}).setdefault(r["label"], set()).add(r["review"])
    size = lambda labels: len(set().union(*labels.values()))  # noqa: E731
    return {g: {x: sorted(rs) for x, rs in sorted(labels.items(), key=lambda kv: (-len(kv[1]), kv[0]))}
            for g, labels in sorted(out.items(), key=lambda kv: (-size(kv[1]), kv[0]))}


def tidy(items, known=(), covered=()):
    """What a model suggested, in shape: at most MAX_IDEAS, each with a group and a reason, none that a field already
    holds (`covered`: the kb's area names). A spelling already in `known` rows is used again."""
    groups = {name_key(r["group"]): r["group"] for r in known}
    labels = {(name_key(r["group"]), name_key(r["label"])): r["label"] for r in known}
    taken, out, seen = COVERED | {name_key(x) for x in covered}, [], set()
    for x in items if isinstance(items, list) else []:
        group, label, why = (" ".join(str(x.get(k) or "").split()) for k in ("group", "label", "why")) if isinstance(x, dict) else ("", "", "")
        g, k = name_key(group), name_key(label)
        if not (g and k and why) or max(len(group.split()), len(label.split())) > MAX_WORDS or {g, k} & taken or (g, k) in seen:
            continue
        seen.add((g, k))
        out.append({"group": groups.get(g, group), "label": labels.get((g, k), label), "why": why})
    return out[:MAX_IDEAS]


def shown(rows):
    """The groups and labels so far, as the digest prompt lists them."""
    lines, left = [], MAX_SHOWN
    for group, labels in counts(rows).items():
        some = list(labels)[:left]
        left -= len(some)
        if some:
            lines.append(f"- {group}: {', '.join(some)}")
    return "\n".join(lines) or "(none yet)"


def table(rows):
    """What `ingest concepts labels` prints: each group and label with how many reviews have it."""
    if not rows:
        return "no label ideas yet: a digest sets them aside"
    out = [f"{len(rows)} label idea(s) from {len({r['review'] for r in rows})} review(s)"]
    for group, labels in counts(rows).items():
        out.append(f"\n{group} ({len(set().union(*labels.values()))} reviews)")
        out += [f"  {len(rs):>4}  {label}" for label, rs in labels.items()]
    return "\n".join(out)
