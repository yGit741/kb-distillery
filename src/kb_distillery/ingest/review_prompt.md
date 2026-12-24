# Digest a reviewed paper: fill the review claims

The source below is a paper (its pages are marked `[page N]`), followed by {reviewer}'s post about it. Fill the JSON
template. Write everything in English, even when the post is in another language, for someone who works with AI and
wants to understand the subject. These pages are a library of reviews, not one person's research project. Plain, full
sentences; explain a technical term the first time; numbers where the paper gives them. All math in LaTeX (`$…$`), and
only where an idea needs it. The page is short, about 400 words in all: keep to the word limit of each field, and do
not say the same thing in two fields. Every claim comes from the paper or the post; end a sentence that comes from general knowledge with "(general
knowledge)". Leave a field empty rather than fill it with nothing to say.

**Acronyms.** Spell out every acronym where it first appears in each field ("a large language model (LLM)"). The first
sentence of a concept's `definition` gives the full name when the concept's name is or holds an acronym: "CLIP
(Contrastive Language-Image Pre-training) is a model that …". When a name has no official long form, say what it refers
to ("SimCLR is the name of a method …") and never invent one. Leave exact quotes as they are.

## Fields

- `title`, `authors`, `organizations` (the authors' affiliations as the paper prints them, short names, no
  departments), `year`, `url` (the paper's arXiv abs URL or DOI when the text shows it), `citekey`.
- `review`: the post's review number (an integer) when the post states one; `review_date` (YYYY-MM-DD) when it
  states one; `co_reviewers`: other people the post says wrote it with {reviewer} (names), else [].
- `take`, from the POST only, never from the paper:
  - `verdict`: one or two sentences: {reviewer}'s overall judgement, in
    their spirit, at most 35 words, in English only (translate a phrase you quote).
  - `liked`: what {reviewer} praised (0 to 2 items). `doubts`: their reservations (0 to 2). `own_work`: experience or
    experiments of {reviewer} or a co-reviewer that the post brings in (0 to 2). At most 20 words an item. Leave a list empty when the post has none.
- `summary`: one paragraph: the problem, what the paper does about it, the main result; at most 80 words.
- `method`: how it works: the core idea in plain words, at most 120 words; leave
  out settings, dataset sizes and training details unless the idea needs them.
- `results_table`: the key numbers as rows {benchmark, setup, base, result} (0 to 5 rows; [] when the paper has no
  such numbers). `results`: 0 to 2 sentences of at most 25 words on what it found that
  the table does not say.
- `figure`: the `ref` of the one figure below that shows the main result best; "" when none does.
- `limitations`: what the paper says it does not do and where it fails (0 to 3, at most 20 words each).
- `links`: the paper's own code, dataset, model or project page: {url, what}, `what` being one of code, dataset,
  model, project page. Only addresses printed in the paper, copied exactly; never one you remember. [] when none.
- `areas`: one to three areas from the list below.

## Concepts: what the paper has to do with them

`mentions` lists the concepts this paper and its review deal with, up to {max_mentions}. A concept is one of:

{types}

For each mention:

- `concept`: the slug of a concept listed below when the paper means that one, whether it has a page or is waiting for
  one (compare the definitions: the same name can stand for two things); else the slug of an item of `new_concepts`.
- `role`: "main" when the paper explains, changes, tests, answers or depends on the concept, "passing" when it only
  names it. Record passing mentions too, when another paper could plausibly share the concept.
- `kind`: `introduces` (the paper proposes it; at most {max_introduces}), `uses` (it builds on
  it, applies it or tests with it) or `addresses` (a question the paper helps answer; the only kind for a question).
- `about`: true when the review is mainly about this concept (at most {max_about}), else false. For a question: true
  when answering it is the main point of the paper.
- `says`: one plain sentence on what this paper says about the concept or does with it, or, for a question, how it
  answers it. A reader sees it on the concept's page next to other papers, so it must make sense there.
- `quote`: for "main" only: a sentence or clause copied EXACTLY from the paper's text (not from the post, not
  paraphrased; 6 to 30 words) that shows it. A quote that is not in the paper is dropped. "" for "passing".

`resources` is the complete list, up to {max_resources}, of the released models, datasets and benchmarks that the paper
trains on, tests with, compares on or builds on. Go through the experiments, the tables and the appendix, and list each
one, also the common ones: other papers share exactly those. They go here only, never in `mentions` or `new_concepts`.
Leave out what the paper only cites, and a model or method whose working this paper explains (that is an idea).

- `name`: its usual name. For a model, the family without version or size ("Qwen", not "Qwen2.5-7B-Instruct"), once per
  family. `also_called`: other names of the same thing, and the versions the paper uses (0 to 4); never
  the larger set or family it is taken from. `what`: "model", "dataset" or
  "benchmark". `area`: the one area from the list below it belongs to.
- `definition`: one or two plain sentences on what it is in general. `says`: one plain sentence on what this paper does
  with it. `kind`: "introduces" or "uses".
- `quote`: a sentence or clause copied EXACTLY from the paper that shows the use (6 to 30 words); "" when there is none.
- `example`, `scoring`: for a dataset or benchmark: one example item, and how it is scored; "" when the paper does not say.

`new_concepts` holds one item for each concept that is not listed below:

- `slug`: short kebab-case of its usual name. `name`: its usual name; a question is written as a question of under 80
  characters, ending in "?". `type`: one of {type_ids}. `also_called`: its other names and spellings (0 to 4).
- `definition`: one or two plain sentences on what it is in general, not what this paper did with it.
- `area`: the one area from the list below it belongs to.
- `variant_of`: the slug of the broader concept it is a version of (listed below or in this answer); "" when none. A fix
  for a problem or a part of a method is not a version of it.
- `formula`: for an idea or math tool that rests on one: {latex, symbols: {symbol: meaning}}, from the paper; else null.

Rules: a concept is something other papers can share, so skip the paper's own small parts, module names and settings.
A benchmark, dataset or released model belongs in `resources`; the idea behind it is an idea. A measure or formula this
paper defines is an idea, or a part of the idea it serves, never a math tool. A question is a real open problem
several papers could answer, broad enough for them, and never about one paper's method. When two types fit, choose by
what most papers do with the concept. Do not add a mention to fill a type.

Leave `concepts` empty and keep `raw` and `raws` as given.
