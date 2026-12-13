# HTTP API

The app talks to a typed HTTP API. It is served by `python -m kb_distillery.server --port 8765`, which `distill launch` starts.

| What | Where |
|---|---|
| API | `/api/...` |
| OpenAPI schema | `/openapi.json` |
| Interactive docs | `/docs` |
| React app | `/app` |

The server listens on loopback only. A request must carry a loopback `Host` header. A request that changes data (POST, PUT, PATCH, DELETE) must also carry a loopback `Origin` header. Browsers send it. With curl, add `-H 'Origin: http://127.0.0.1:8765'`. The body limit is 4 MB.

The API follows the knowledge base the server was started with.

## Get the schema

```bash
pixi run python -c "from kb_distillery.server.app import create_app; import json; print(json.dumps(create_app().openapi(), indent=2))" > openapi.json
```

`pixi run api-schema` writes the TypeScript types for the app from the same schema. `pixi run api-schema-check` fails when the committed file is stale.

## Endpoints

This table is generated from the schema on `main`.

| Method and path | Does |
|---|---|
| `GET /api/kb` | The active knowledge base: `kb.toml`, folder, git, types. |
| `GET /api/kb/list` | Knowledge bases the app can load; each row says whether it is starred. |
| `GET /api/kb/stats` | Graph size of each one: concepts, sources, concept-to-concept edges (the header menu sorts by it). |
| `PUT /api/kb/{id}/star` | Star or unstar one (`{"starred": true}`); kept in `<bases dir>/.stars.json`, never inside a kb. |
| `GET /api/pages` | Every page as a card, plus links and wanted pages. |
| `GET /api/pages/{slug}` | One page: markdown, backlinks, suggestions. |
| `GET /api/path` | Shortest undirected link paths between two pages. |
| `GET /api/search` | Full-text search over the pages. |
| `GET /api/assets/vault` | An image a page embeds, resolved under `raw/`. |
| `GET /api/assets/chat` | An extracted chat visualization. |
| `GET /api/graph` | The wiki link graph. |
| `GET /api/artifacts` | The artifact layer of a KB (`?kb=<id>`, default the active one): `artifacts/graph.json` (nodes, links, views, fact cards) as a builder wrote it, plus `cites`, the fact ids each page cites. 404 when the KB has none. |
| `POST /api/graph/cypher` | Run a read-only Cypher query (supported subset). |
| `POST /api/graph/shape` | Turn free text into a graph view: Cypher selection plus a style clause. |
| `POST /api/graph/layers` | Turn a `>` sentence the rules parser could not read into layer objects (show, hide, style) through the shared LLM tool. |
| `GET /api/graph/queries` | Named graph queries. |
| `POST /api/graph/queries/{name}` | Run a named graph query. |
| `GET /api/citations` | Citation graph among cataloged papers. |
| `GET /api/relations/proposals` | Relation proposals in a confidence range, best first. |
| `GET /api/review/deck` | The Review deck (flag `ui.review-deck`): one card per hunk of every open proposal, with its context and blast radius. |
| `POST /api/review/apply` | Apply the deck's decisions per proposal in one batch: applied, rejected, or left waiting. |
| `POST /api/review/{pid}/hunks/{hid}/rewrite` | Rewrite one card's text from the owner's sentence (one model call through the shared LLM tool, `backend` per call). |
| `POST /api/review/{pid}/revert` | Back to a proposal's previous revision, as a new revision. |
| `POST /api/review/split` | Split a page where the model suggests; the parts arrive as a restructure proposal. |
| `GET /api/corpus` | Raw files of one format with digest columns. |
| `GET /api/raw/{path}` | Manifest facts and a text excerpt. |
| `GET /api/raw/{path}/card` | One raw file as a Home pipeline card. |
| `POST /api/raw/{path}/digest` | Run an easy digest on one raw file. |
| `GET /api/raw/{path}/file` | The raw file itself, read-only. |
| `GET /api/raw/{path}/thumb` | Page-1 image of a raw PDF. |
| `GET /api/videos/{path}` | One video bundle as structured data. |
| `GET /api/scopes` | All scopes with coverage. |
| `POST /api/scopes` | Create or update a scope. |
| `GET /api/scopes/{slug}` | One scope: rows and projection. |
| `DELETE /api/scopes/{slug}` | Delete a scope. |
| `POST /api/scopes/{slug}/duplicate` | Copy a scope under a new slug. |
| `POST /api/scopes/resolve` | Graph node ids to raw files. |
| `GET /api/health` | Health snapshot of the knowledge base. |
| `GET /api/pipeline` | Ingestion and digestion snapshot. |
| `GET /api/ops` | Operations snapshot. |
| `GET /api/lifecycle` | Git lifecycle snapshot. |
| `GET /api/think` | Top-level think notes, newest first. |
| `GET /api/think/{name}` | One think note. |
| `PUT /api/think/{name}` | Save a think note. Uses an optimistic lock on `base_mtime`. |
| `POST /api/think/capture` | Append a quick thought to the inbox note. |
| `GET /api/share/status` | Last deploy of the private site. |
| `GET /api/flags` | The flag registry and each flag's value. |
| `PUT /api/flags/{name}` | Set or clear a runtime flag override. Needs the owner token. |
| `GET /api/backlog` | Backlog items with plan status. |
| `POST /api/chat` | Ask the chat. The reply is a server-sent event stream. With the agent backend and no scope, `kbs` (ids from `/api/kb/list`) lets the agent also read those knowledge bases: their `wiki/` and text `raw/` files, read-only, for that turn. |
| `GET /api/chat/status` | Backend, auth, keys (hints only) and spend. |
| `GET /api/chat/settings`, `POST /api/chat/settings` | Read and update chat settings. |
| `GET /api/chat/prompts` | Prompt presets. |
| `GET /api/chat/keys`, `POST /api/chat/keys`, `DELETE /api/chat/keys/{name}` | List, store and remove keys. Only hints are returned. `POST /api/chat/keys/remove` is the older form of the delete. |
| `POST /api/chat/saved` | Save a chat to `raw/inbox/`. |
| `GET /api/sessions` | Saved chat sessions, newest first. |
| `GET /api/sessions/{id}` | One saved chat session with its messages. |
| `PUT /api/sessions/{id}` | Create or replace a chat session. |
| `PATCH /api/sessions/{id}` | Rename a chat session. |
| `DELETE /api/sessions/{id}` | Delete a chat session. |
| `GET /api/views` | Pinned graph views of the knowledge base. |
| `POST /api/views` | Pin a view (one knowledge step). |
| `PATCH /api/views/{id}` | Rename a pinned view (one knowledge step). |
| `DELETE /api/views/{id}` | Unpin a view (one knowledge step). |
| `GET /api/favorites` | Favorite pages: `{slugs}`, sorted. |
| `POST /api/favorites` | Mark a page as a favorite, body `{slug}` (one knowledge step). |
| `DELETE /api/favorites/{slug}` | Unmark a favorite (one knowledge step). |
| `GET /api/recent` | Recent shaping steps, local to this machine. |
| `POST /api/recent` | Append a recent step; the last 20 are kept. |
| `DELETE /api/recent` | Clear the recent steps. |

The model names in the schema use the data model's words: `layer` is `source`, `collection` or `concept`, and `depth` is `listed`, `easy`, `full` or `deep`.

## Graph views from free text

`POST /api/graph/shape` turns a request such as `show papers that mention tensor rank, group by source, colour by type` into a view: Cypher that selects the nodes, plus a style clause that says how to draw them.

```bash
curl -s -H 'Origin: http://127.0.0.1:8765' -H 'content-type: application/json' \
  -d '{"text": "papers that mention tensor rank; group by layer; colour by type"}' \
  http://127.0.0.1:8765/api/graph/shape
```

Request: `text` (up to 4000 characters), `limit` (1 to 500, default 500), `backend` (`subscription`, `api` or `batch`; optional).

Response: `cypher` (a string, or `null`), `style` (the typed spec), `style_text` (the same style as a clause list), `explanation`, `source` (`cypher` or `llm`), `warnings`, and the selection's table (`columns`, `rows`, `row_count`, `truncated`; the first columns are node slugs), plus `backend` and `usd` when a model was asked.

What the text can be:

| Text | What happens |
|---|---|
| Starts with `MATCH (` (any case) | Raw Cypher, run as written. A style clause may follow a line that starts with `--` or `style:`. No LLM. |
| A style clause list only | `cypher` is `null`, `rows` is empty: keep the current node set. No LLM. |
| Anything else | One call through `kb_distillery.llm`. The prompt carries the Cypher subset, this knowledge base's node labels and edge kinds, the style grammar and a few examples. The reply is run once to check it. When the Cypher or the style is rejected, the error goes back to the model once. |

The style clauses are separated by `;` or a new line:

| Clause | Takes |
|---|---|
| `group by` | a node property (`type`, `layer`, `depth`, `maturity`, `areas`, `year`, `title`, `slug`, `path`), `label` or `edge-kind` |
| `colour by` (or `color by`) | a node property, `label` or `degree` |
| `size by` | `degree` or a node property |
| `layout` | `force`, `radial`, `grid` or `timeline` |
| `hide` | a node label (`hide Paper`) or an edge kind (`hide MENTIONS`, all caps). `hide label x` and `hide edge x` say which when the spelling is ambiguous. Repeatable, or comma separated. |
| `label` | the node property shown as the node's text |

A later clause of the same kind replaces an earlier one. The same grammar is in `kb_distillery.graph.shape`; `python3 -m kb_distillery.search.cypher shape "<text>"` prints the response as JSON.

Statuses: `422` when the text cannot become a valid view (the unknown clause or the Cypher engine's hint is in `detail`; an LLM answer gets one retry before this), `400` when `$KB_LLM_BACKEND` names an unknown backend (an unknown `backend` in the body is a schema `422`), `502` when the backend failed (no login, no key, API unreachable). A hidden label or edge kind the knowledge base does not have comes back as a warning, not an error.

The model is `haiku`. The backend is `subscription` unless `backend` or `$KB_LLM_BACKEND` says otherwise. With `batch` the request waits up to five minutes for the batch to end, is never retried, and answers `502` if it has not finished, because a page waits on this call; for bulk work use the `api` or `subscription` backend.

### Layers from a sentence

`POST /api/graph/layers` is what the graph line's `>` falls back to (flag `graph-intent`) when its rules cannot read a sentence. It answers layer objects (never Cypher): the same objects the app holds as its view stack, plus each one printed as a line of the query language.

Request: `text` (up to 4000 characters), `op` (`replace`, `stack` or `remove`; default `replace`), `backend` (`subscription`, `api` or `batch`; optional), `fallback` (`subscription`, `api`, `batch` or `none`; optional).

Response: `layers`, `lines` (one per layer), `explanation`, `backend` (the one that answered), `fallback_from` (the backend tried first, when another took over), `usd`, `warnings` (a page type, area or link type this knowledge base does not have). Status codes: 400 unknown backend, 422 the model's answer was not a valid list of layers (`detail` carries the reason and the answer, nothing is guessed), 502 no backend could answer.

**Billing.** The call goes through `kb_distillery.llm`, so it is billed on the backend you pick: the subscription by default (`$KB_LLM_BACKEND`), which is not charged per call. When the subscription is unavailable, fails or is rate-limited, the request is retried once on the API if a key exists (`fallback` defaults to `api` in that case; send `none` to turn it off). `batch` can be chosen per request, but it waits minutes to hours and does not suit a line you are typing. The response echoes `usd`, and the graph line says which backend answered and the cost when the API did.

## Favorites

A favorite is a binary mark on a wiki page, kept in the knowledge base in `meta/favorites.json` (`{"v": 1, "slugs": [...]}`, sorted). `GET /api/favorites` returns `{slugs}`; `POST` takes `{slug}`, `DELETE /api/favorites/{slug}` unmarks. Each change is one knowledge step (`kb(refine): favorite add <slug> (kb-x.y.z)`), made by the same code as `distill ops favorite add|remove|list`. Marking twice or unmarking a page that is not marked is a no-op (`ok: false`, `reason: already|absent`); a slug that is not a wiki page is 404. `?kb=<id>` reads another knowledge base; every write there, and on a server started with `KB_READ_ONLY=1`, is **405**.

## Protected pages

A protected page needs the owner's approval for some changes, kept in the knowledge base in `meta/protect.json` (`{"v": 1, "pages": {"<slug>": "structure" | "content"}}`). `GET /api/protect` returns `{pages}`; `POST` takes `{slug, level}` with `level` one of `none`, `structure`, `content`. Each change is one knowledge step, made by the same code as `distill ops protect set|list`; setting the level a page already has is a no-op (`ok: false`, `reason: already`), a slug that is not a wiki page is 404, and `?kb=<id>` or `KB_READ_ONLY=1` make every write **405**. Proposals carry `protected` (`{slug: level}`) and each hunk `needs_owner`; the Review deck's cards carry `protected` and the tier `explicit`. Applying a protected hunk that only has a suggested accept is **403**.

## Pinned views and recent steps

A pinned view is `{id, name, created, spec}`. `spec` is a JSON object the app owns (query, style, filters, layout, camera); the server stores it as given and never reads it. Views live in the knowledge base, in `meta/views.json`, and are committed.

- `POST /api/views` takes `{name, spec, id?}`. The `id` defaults to a slug of the name, made unique. `PATCH /api/views/{id}` takes `{name}`. `DELETE /api/views/{id}` removes the view.
- Each change is one knowledge step, `kb(refine): pin view <name> (kb-x.y.z)`, made by the same code as `distill ops view pin|unpin|rename`. `distill ops undo` reverses one, and `distill ops restore` brings the pinned views back to the snapshot with the rest of the knowledge. It is refused with 409 while an ops session is open or when lint rejects the knowledge base. A bad name or spec is 400, an unknown id is 404.
- `GET /api/views?kb=<id>` reads another knowledge base's views in multi-kb mode (flag `kb-view`). Every write on another knowledge base is **405**, and so is every write of these routes (views and recent steps) on a server started with `KB_READ_ONLY=1`; other routes do not read that variable. The body is `{"error": "..."}`.

Recent steps are `{at, text, spec}`, oldest first, kept in `<kb>/.local/recent.json`. That file is never committed: `distill init` ignores `.local/`, the server also adds it to the repository's local exclude file, and the ops commit path never stages it. `POST /api/recent` takes `{text, spec?}` and trims the list to the last 20.

## Draft space

Runtime flag `drafts.capture` (every route is 404 while it is off). A draft is a folder `<bases dir>/.drafts/<id>/`, outside every knowledge base: dropped files and captured addresses wait there until they are promoted to one knowledge base or discarded. No route calls a model.

| Route | What it does |
|---|---|
| `GET /api/draft-space` | The drafts, newest first. |
| `POST /api/draft-space` | A new, empty draft (`{"title"}`). |
| `GET /api/draft-space/{id}` | One draft with its items. `DELETE` discards it. |
| `POST /api/draft-space/{id}/files` | Drop files in (multipart `files`, 64 MB each). They are stored as they are. |
| `POST /api/draft-space/{id}/urls` | Capture an address (`{"url"}`). A YouTube video becomes its transcript (Markdown) plus the links of its description, each ticked when it reads as a source and unticked when it reads as promotion; a page or a PDF is saved as it is. Only public http(s) addresses are fetched. |
| `PUT /api/draft-space/{id}/items/{item}/links` | Set the ticks (`{"picked": [url]}`). |
| `POST /api/draft-space/{id}/items/{item}/links/fetch` | Fetch the ticked links into the draft, one level deep: a fetched page lists no links of its own. A link that fails keeps its tick and carries `error`. |
| `DELETE /api/draft-space/{id}/items/{item}` | Take one item out. |
| `POST /api/draft-space/{id}/promote` | Hand the files (`{"kb", "items": []}`, empty = all) to the inbox of ONE knowledge base: a `kb(catalog)` step there, run in a process started on that knowledge base. The draft is kept and remembers where it went. |

## Chat sessions

Past chats have one home on the machine that runs the server: one file per chat, `<kb>/.local/sessions/<id>.json`. They are never committed: the first write puts a `.gitignore` of `*` inside `.local/` and, when the knowledge base is a repository, adds `.local/` to its local exclude file.

A session is `{id, title, created, updated, model, effort, backend, messages, usage}`. `messages` is stored as the chat screen keeps it and is never interpreted. `usage` is computed on save: `turns` is the number of questions and `cost_usd` the sum of the answers' billed cost (subscription turns add nothing).

- `id` is lowercase letters, digits, dashes and underscores, at most 64 characters (the chat screen uses its chat id without the `kb-chat:` prefix).
- `GET /api/sessions` returns `{sessions: [{id, title, created, updated, turns, cost_usd, preview, model, effort, backend}]}`, newest `updated` first. `preview` is the first line of the first question. A damaged file is left out of the list.
- `PUT /api/sessions/{id}` takes `{messages, title?, created?, model?, effort?, backend?}` and replaces the whole document. A new session takes `created` from the body or now, and its title from the first question; an existing one keeps its `created` and its title unless a `title` is sent, so a rename survives the next save. `updated` is set by the server. A document over 4 MB is refused.
- `PATCH /api/sessions/{id}` takes `{title}`. `DELETE /api/sessions/{id}` removes the file.
- Errors are `{"error": "..."}`: 400 for a bad id, title or body, 404 for an unknown session, 409 when the file of a session you read or rename is damaged (a `PUT` replaces it), 500 when the file cannot be written. On a server started with `KB_READ_ONLY=1` every write is **405**; the two reads still work.

The chat screen uses these when the `agent-mode` flag is on: it saves the chat after each finished turn, copies the chat its browser tab holds once on first load, and lists past chats in the session panel. With the flag off the chat stays in the browser tab, as before.

## Add an endpoint

Add a model in `src/kb_distillery/server/models/`, a router in `src/kb_distillery/server/routers/`, a test in `tests/server/`, and run `pixi run api-schema`. The app includes every router module automatically. See `src/kb_distillery/server/README.md`.
