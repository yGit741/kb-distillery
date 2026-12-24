"""Acronyms in page titles: which ones a page's first sentence leaves unexplained."""
import re

_CAPS = re.compile(r"[A-Za-z0-9]+")
_NAMES_IT = re.compile(r"\b(?:stands for|short for|is the name of|refers to|is named after|no (?:official|full) (?:name|expansion))\b", re.I)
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
    return [a for a in acr if not any(words[i] not in _SKIP and _spells(words[i:], a.lower()) for i in range(len(words)))]
