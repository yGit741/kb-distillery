# Digest a reviewed paper — fill the review claims

The source below is a paper (its pages are marked `[page N]`), followed by {reviewer}'s post about it. Fill the JSON
template. Write everything in English, even when the post is in another language. Write for a practitioner of AI,
not for a thesis: what the paper does, what it found, whether it matters. Plain sentences; numbers where the paper
gives them. All math in LaTeX (`$…$`), and only where an idea needs it.

## Fields

- `title`, `authors`, `year`, `url` (the paper's arXiv abs URL or DOI when the text shows it), `citekey`.
- `review`: the post's review number (an integer) when the post states one; `review_date` (YYYY-MM-DD) when it
  states one; `co_reviewers`: other people the post says wrote it with {reviewer} (names), else [].
- `take` — from the POST only, never from the paper:
  - `verdict`: one or two sentences: {reviewer}'s overall judgement, in their spirit (quote a short phrase if it fits).
  - `liked`: what {reviewer} praised (0–3 items). `doubts`: their reservations (0–3). `own_work`: experience or
    experiments of {reviewer} or a co-reviewer that the post brings in (0–3). Leave a list empty when the post has none.
- `in_short`: one paragraph: what the paper does.
- `problem`: why it matters; the gap it addresses.
- `method`: the core idea in plain words (how it works, at the level a practitioner needs).
- `results_table`: the key numbers as rows {benchmark, setup, base, result} (0–6 rows; [] when the paper has no
  benchmark numbers). `results`: other key results as short sentences (1–4).
- `drivers`: what the ablations say actually drives the gain (0–4). `limitations`: the paper's own limitations and
  failure cases (0–4).
- `recommendations`: references and recommendations: code or project links the paper gives, when it is worth trying,
  the cheapest lesson to apply (1–3).
- `areas`: one to three areas from the list below.
- `open_questions`: at most {max_questions} short question (under 80 characters) the paper or the post leaves open,
  only when it is a real open problem worth a page; [] otherwise. If the paper `addresses` a question, leave this empty.

## Relations: how the paper relates to concepts (strict)

`relations` links the paper to concepts — ideas such as a method, a phenomenon, a benchmark, or an open question.
Allowed kinds: {kinds}.

- `introduces`: the paper itself proposes it as its contribution (at most {max_introduces}).
- `extends`: the paper says it builds on or generalises it. `uses`: the paper applies it as a tool or component.
- `evaluated-on`: a benchmark or dataset the paper reports results on.
- `addresses`: the one question the paper tries to answer (write `to` as the question itself, ending in "?"); at
  most one per paper.
- `contradicts`: the paper reports a result against a claim it names; `note` must say why in one sentence.
- `example-of`: the paper places itself in that broader family.

Rules:
1. Every relation needs `quote`: a sentence or clause copied EXACTLY from the paper's text (not from the post, not
   paraphrased; 6 to 30 words) that states the relation. A relation whose quote is not in the paper is dropped.
2. Every kind is optional. Most papers have 2 to 4 kinds; leaving a kind empty is correct. Never add a relation to
   fill a kind. Do not link a concept the paper only mentions in passing.
3. `to` is a slug: reuse the slug of an idea listed below when the paper means that idea; otherwise make a short
   kebab-case slug of the concept's usual name (`propose-probe-compose`, `llm-as-judge`).
4. For each `to` that is not in the list below, add an item to `new_ideas`: `slug`, `name` (its usual name),
   `definition` (one or two plain sentences: what it is, not what this paper did with it), `broader` (the slug of a
   broader idea: one from the list below, or another concept this paper links to; "" only when none fits) and `area` (the
   one area from the list below it belongs to).

## Related concepts

`related`: 0 to 3 links between ideas that are neither broader/narrower nor the same thing but that a reader of one
should know about: `from` is one of this paper's concept slugs, `to` is an idea from the list below (or another of
this paper's concepts), and `note` says in one sentence how they relate, as this paper shows it. Leave it empty
rather than link loosely.

## Findings

`findings`: 0 to 3 statements the paper establishes about one of its concepts (`idea` is that concept's slug),
with `stance` "supports" or "contradicts" and an exact `quote` from the paper, as for relations. Only findings the
paper backs with evidence.

Leave `concepts` empty and keep `raw` and `raws` as given.
