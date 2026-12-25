"""Acronyms in page titles: which ones a page's first sentence leaves unexplained."""
import re

_CAPS = re.compile(r"[A-Za-z0-9]+")
_NAMES_IT = re.compile(r"\b(?:stands for|short for|is the name of|refers to|is named after|no (?:official|full) (?:name|expansion))\b", re.I)
_X = re.compile(r"^cross")                                     # an X stands for it: Cross-Covariance Image Transformer (XCiT)
_SKIP = {"a", "an", "and", "as", "at", "by", "for", "from", "in", "of", "on", "or", "the", "to", "with", "via"}


def acronyms(title):
    """The acronyms of a title: words written mostly in capitals, `ARC-AGI` as two. A plural s is dropped."""
    out = []
    for w in _CAPS.findall(re.sub(r"\$[^$]*\$", " ", title or "")):
        w = w[:-1] if len(w) > 2 and w.endswith("s") and w[:-1].isupper() else w
        letters = [c for c in w if c.isalpha()]
        if sum(c.isupper() for c in letters) >= 2 and sum(c.isupper() for c in letters) * 2 > len(letters) and w not in out:
            out.append(w)
    return out


def _spells(words, letters):
    """Can `letters` be read off the starts of these words, in order (`low rank adaptation` -> lora)? Small words may
    be skipped, every other word gives at least its first letter."""
    if not letters:
        return True
    if not words:
        return False
    w, rest = words[0], words[1:]
    n = 0
    while n < len(w) and n < len(letters) and w[n] == letters[n]:
        n += 1
        if _spells(rest, letters[n:]):
            return True
    return w in _SKIP and _spells(rest, letters)


def _in_brackets(acronym, sentence):
    """Does the sentence give the long form in brackets, or the acronym in brackets after it (`Microsoft Common Objects
    in Context (MS-COCO)`, `SimCLR (a Simple Framework for Contrastive Learning of ...)`)? There the letters may skip words."""
    for m in re.finditer(r"\(([^()]*)\)", sentence):
        before = [w.lower() for w in _CAPS.findall(sentence[:m.start()])][-12:]
        inside = [w.lower() for w in _CAPS.findall(m.group(1))]
        name, named = acronym.lower(), False
        if name in inside and len(inside) <= 3:
            longs = [before[i:] for i in range(len(before))]
        elif name in before[-3:]:
            if _marked(m.group(1), name):
                return True
            longs = [inside[i:] for i in range(len(inside)) if all(w in _SKIP for w in inside[:i])]
            named = all(w[0].isupper() for w in _CAPS.findall(m.group(1)) if w.lower() not in _SKIP)
        else:
            continue
        if name[0] == "x":
            longs = [[_X.sub("x", w) for w in words] for words in longs]
        for words in longs:
            if len([w for w in words if w not in _SKIP]) >= 2 and words[0][0] == name[0] and _spells_loosely(words, name, named):
                return True
    return False


def _marked(long, letters):
    """Do capitals inside the words mark where the letters come from (`BIg Bench for LaRge-scale Database` -> bird)?
    In a name that starts with a capital, so does the start of a word (`Yet another RoPE extensioN method` -> yarn)."""
    long = re.sub(rf"\b{re.escape(letters)}s?\b", "", long, flags=re.I).strip()        # the acronym itself explains nothing
    if not re.search(r"[a-z][A-Z]|[A-Z]{2}[a-z]", long):
        return False
    caps = iter(m.group().lower() for m in re.finditer(r"[A-Z]|\b[a-z]" if long[0].isupper() else "[A-Z]", long))
    return long[0].lower() == letters[0] and all(c in caps for c in letters)


def _spells_loosely(words, letters, named=False):
    """Are the letters in these words in order, at least half of them at the start of a word, or, in a name written
    in capitals (`named`), with every word but the small ones giving its start (`Molecular Sets` -> moses)?"""
    full = len([w for w in words if w not in _SKIP])
    best = {(0, 0)}                                    # (letters found, of them at a word's start)
    for w in words:
        new = set(best)
        for found, starts in best:
            at, n, s = 0, found, starts
            while n < len(letters) and (k := w.find(letters[n], at)) >= 0:
                if at == 0 and k:                      # a word that does not start with the letter gives none
                    break
                s += k == 0
                n, at = n + 1, k + 1
                new.add((n, s))
        best = new
    return any(n == len(letters) and (s * 2 >= len(letters) or named and s >= full) for n, s in best)


def first_sentence(text):
    m = re.search(r"(?<=[^\s.][^\s.])[.!?](?=\s+[A-Z\[$]|\s*$)", text.strip())
    return text.strip()[:m.end()] if m else text.strip()


def unexplained(title, text):
    """The acronyms of `title` that the first sentence of `text` does not spell out. A sentence that says what the name
    refers to ("X is the name of ...") counts, for a name with no official long form."""
    sentence = first_sentence(re.sub(r"\]\([^)]*\)", "]", text or ""))
    if _NAMES_IT.search(sentence):
        return []
    acr = acronyms(title)
    own = {a.lower() for a in acr} | {a.lower() + "s" for a in acr}
    words = [w.lower() for w in _CAPS.findall(sentence)]
    words = [w for w in words if w not in own]
    short = re.sub(r"\s*\([^()]*\)$", "", title or "")
    bare = sentence.replace(f"{title} (", f"{short} (", 1)              # `HiPPO-LegS (scaled memory) (High-order ...)`
    return [a for a in acr if not any(words[i] not in _SKIP and _spells(words[i:], a.lower()) for i in range(len(words)))
            and not _in_brackets(a, sentence) and not _in_brackets(a, bare)]
