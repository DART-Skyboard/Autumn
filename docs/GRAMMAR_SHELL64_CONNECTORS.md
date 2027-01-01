# Grammar reference, connectors, and native shell64

Sequence: grammar first, then connectors. Ash Tree Reflex connects only to
shell64 files; Ergo is one connector, not the core.

## Load order (add to index.html after autumn-nlp.js, before/around the grammar engine)

```html
<script src="js/autumn-grammar-reference.js"></script>
<script src="js/shell64-native.js"></script>
<script src="js/autumn-requests.js"></script>
<script src="js/autumn-connectors.js"></script>
```

All four are self-mounting classic scripts with off-switches
(`window.AUTUMN_GRAMMAR_REFERENCE=false`, `window.AUTUMN_CONNECTORS=false`).
The grammar reference attaches to `AutumnGrammarEngine.grammarReference` when
the engine appears and can fill missing keys in the existing
`nlp/grammar-dictionary.json` schema via `mergeIntoGrammarDict(dict)` without
overwriting existing values. Core grammar allocation is fully local/static:
`AutumnGrammarReference.allocate(prompt)` annotates every character (class,
name, role, tool, shell), token (type, POS, grammatical role), sentence
(type, terminator, subject/predicate/object), punctuation roles, order, and
grammar intent/tense — including voice-transcript input with fillers and no
punctuation.

## Connector menu

`autumn-connectors.js` injects a CONNECTORS button beside KEYS/profile
(fixed-position fallback). Connectors:

- **Ergo Shell64** — converted model in the Hugging Face bucket
  `dartspacepunk/Shell-64-Ergo-Uncensored-bucket`; Connect fetches
  `shell64/index.json` and reports completion/shards. Full in-browser
  inference still needs a JS/WASM `.s64c` decoder (rANS) plus range-fetch
  strategy; the ~500 GB model cannot load whole. Manifest/header inspection
  is the integration point.
- **Transmute** — converter tool for people converting models to shell64
  themselves: https://github.com/DART-Skyboard/shell64/tree/main/tools/transmute
- **Native Shell64 (Ash Tree)** — the first native shell64 file, built from
  small chunks (below), seeded from the grammar reference.

## Native shell64 chunks

`js/shell64-native.js`: chunk = `{id, kind, entries:[{key, tool, field,
kind, angle, value}]}` with Tool Radian states (tool m|p|e|h|s|k|r, kind
d-|d+|db|d, angle degrees −45..45 — variables and degrees, no weight
decimals). Manifest lists chunks in assembly order with FNV-1a checksums over
canonical JSON entries. `assemble(manifest, chunksById)` verifies order,
counts, and checksums and produces one `shell64-index`; `splitIndex` does the
reverse. Seed chunks live in `shell64-native/seed/` (grammar, punctuation,
sequence; 47 states). Intended home for the growing native file: the private
`DART-Skyboard/leatr-ash` repo under `ashtree/shell64-native/`, chunks added
incrementally and assembled into the large index later. Load seed data with:

```js
window.Shell64NativeSeed = { manifest, chunks }; // fetched JSON
```

## In-app requests (admin-gated where noted)

`AutumnRequests.request(text)` and the connector panel request box accept:
`help`, `connectors list`, `grammar allocate <text>`, `grammar check <text>`,
`shell64 status`, `connector ergo status`, `connector ergo connect`
(signed-in), `connector transmute`. Admin-only (GitHub admin account,
`window.AUTUMN_ADMIN_USERNAME`, default `dartsolarpunk`): `shell64 build`,
`shell64 assemble`, `connector ergo inspect`, model-file handling. The gate
is UI/request-level, not server-side enforcement.

## Tests

`node tests/test-grammar-reference.js` (14 checks) and
`node tests/test-shell64-native.js` (18 tests), no dependencies.
