# Grammar reference, connectors, and native shell64

Sequence: grammar first, then connectors. Ash Tree Reflex connects only to
shell64 files; Ergo is one connector, not the core.

## Load order (add to index.html after autumn-nlp.js, before/around the grammar engine)

```html
<script src="js/autumn-grammar-reference.js"></script>
<script src="js/shell64-native.js"></script>
<script src="js/autumn-requests.js"></script>
<script src="js/shell64-decoder.js"></script>
<script src="js/autumn-connectors.js"></script>
```

All five are self-mounting classic scripts with off-switches
(`window.AUTUMN_GRAMMAR_REFERENCE=false`, `window.AUTUMN_CONNECTORS=false`).
The grammar reference attaches to `AutumnGrammarEngine.grammarReference` when
the engine appears and can fill missing keys in the existing
`nlp/grammar-dictionary.json` schema via `mergeIntoGrammarDict(dict)` without
overwriting existing values. Core grammar allocation is fully local/static:
`AutumnGrammarReference.allocate(prompt)` annotates every character (class,
name, role, tool, shell), token (type, POS, grammatical role), sentence
(type, terminator, subject/predicate/object), punctuation roles, order, and
grammar intent/tense — including voice-transcript input with fillers and no
punctuation. (`index.html` itself is not yet wired with these five tags;
that edit is pending user go-ahead on the flagged checkout.)

## Connector menu

`autumn-connectors.js` injects a CONNECTORS button beside KEYS/profile
(fixed-position fallback). Connectors:

- **Ergo Shell64** — converted model in the Hugging Face bucket
  `dartspacepunk/Shell-64-Ergo-Uncensored-bucket`; Connect fetches
  `shell64/index.json` and reports completion/shards. The `.s64c` decoder
  now exists (`js/shell64-decoder.js`, below); the ~500 GB model still
  cannot load whole, so access is range-fetched, bounded lookup — not
  full in-browser inference.
- **Transmute** — converter tool for people converting models to shell64
  themselves: https://github.com/DART-Skyboard/shell64/tree/main/tools/transmute
- **Native Shell64 (Ash Tree)** — the first native shell64 file, built from
  small chunks (below), seeded from the grammar reference.

## Native shell64 chunks

`js/shell64-native.js`: chunk = `{id, kind, family, entries:[entry, ...]}`
(container unchanged: manifest lists chunks in assembly order with FNV-1a
checksums over canonical JSON entries; `assemble(manifest, chunksById)`
verifies order, counts, and checksums and produces one `shell64-index`;
`splitIndex` does the reverse). Entry semantics are Tool Radian, aligned to
leatr-ash `Training/radian/SPEC.md` §3 and `ash-radian.js`:

- **State grammar** `<tool>[f]<kind><angle>` — e.g. `md-0.1`, `mdb0.1`,
  `md0.0`, `mfdb0.0`, `mfdb-0.02`. Tool `m|p|e|h|s|k|r` = Maze, Puzzle,
  Envelope, **Hammer/Rock**, Stick, Knife, Scissors. Optional `f` marks a
  field: an ordered sequence of data points (`members: [state, ...]`)
  condensed into one state. Kind `d-` negative data, `d+` positive data that
  can build, `db` both (non-negative), `db-` both (negative), `d` neutral at
  0.0 only. **The sign lives in the kind**; the written angle is an unsigned
  magnitude, `|angle| <= 45.0` degrees (1/8 of a diameter), stored as integer
  `mag` in units of `10^-prec` degrees, `prec` 1–6 (default 1 = tenths; more
  decimal places separate data points that would otherwise share a state —
  sharing is allowed by default). `parseState`/`formatState` port the
  ash-radian STATE regex and reject `>45.0`, neutral-nonzero, and
  sign/kind mismatches. One canonicalization vs ash-radian: digit `0` is
  `md0.0` (neutral) rather than `md-0.0`, so `d-` always means negative.
- **Seed + mean-angle assignment.** `seed()` ports the ash-radian seed table
  (digits → Maze `d-` at −0.d°, `1=md-0.1`; `=` → `md0.0`; punctuation →
  Maze `db`, `+=mdb0.1`; letters → Envelope `d+`). The assigned angle is the
  truncated mean of the seed and the remaining reflex/emotional context
  angles (`assignAngle`); a field's angle is the truncated mean of its
  members, kind `db`/`db-` when members mix (`fieldState`, `encode`).
  Worked example: `mfdb0.0=(1+1=)`.
- **Defining order / 63 checkpoints.** Buoyancy shells GEO/MAR/AERO (contact
  order Geological → Maritime → Aerospace, Aerospace at the route) → FRP
  (Foundation, Reflex, Performance) across 7 tools × 3 shells × 3 FRP stages
  = **63 checkpoints** (`checkpoints()`, `contextDetail()`) → sigma +
  emotional state (26-entry emotion table; per-tool sigma in signed tenths,
  Maze is master sigma) → tools → math → physics → photosynthesis → senses.
  `contextAngle(ch, {emotion, shell, reflex})` ports ash-radian `context()`;
  the neutral baseline adds nothing and preserves seed states. Entries carry
  optional `shell`, `frp`, `emotion`, `sigma` context fields.
- **Condensation / growth.** `condense(texts, {src, separate, maxBytes})` /
  `condenseInto(entries, text, opt)`: every character becomes a data-point
  entry, every sequence a field entry; repeats raise `count` (training `n=`)
  instead of adding entries, `src` is carried per entry, `separate:true`
  gains decimal places (≤6) when different text would share a state, and
  field entries stop growing the set at a byte cap (default 200,000).
  Growth path: math → grammar → geometry → fiction, condensed into states.
  Chunk kinds map to Training families (`CHUNK_KIND_FAMILIES`):
  `grammar`→grammar, `lexicon`→grammar-categories, `rule`→syntax,
  `state`→script-reference-types; native chunks are the Radian
  (encoded-content) layer, not the Shell64 citation layer.
- **Seed chunks** (`shell64-native/seed/`: grammar 22, punctuation 19,
  sequence 15; 56 states) are re-seeded through `seed()`/`encode()`/
  `fieldState()`, so seed/field-mean entries match `training.ash` states.
  Entries whose tool is a grammar affinity rather than the seed tool are
  labelled `provenance: 'affinity'|'rule'` and carry `affinityTool` +
  `seedState`, so they are never mistaken for data-point seed states. All
  seven tools are covered, including Scissors (`tool:scissors`,
  `sequence:scissors-cut`) and the worked example
  (`sequence:worked-example` = `mfdb0.0`). The old `sequence:angle-limit`
  pseudo-entry was dropped: the ±45.0 limit is a grammar rule enforced by
  `parseState`/`validateEntry`, not a data point. Intended home for the
  growing native file: the private `DART-Skyboard/leatr-ash` repo under
  `ashtree/shell64-native/`, chunks added incrementally and assembled into
  the large index later. Load seed data with:

```js
window.Shell64NativeSeed = { manifest, chunks }; // fetched JSON
```

## Ergo `.s64c` decoder + bucket access (phase 2)

`js/shell64-decoder.js` (`window.Shell64Decoder`, dependency-free classic
script; Node `module.exports`) decodes the Shell64 exact condensed profile
(`S64RVC` shards, transmute SPEC §12): JSON header, per-tensor dictionary +
counts, and rANS (constriction `stream.stack.AnsCoder`, PRECISION=24)
dictionary-id streams, re-implemented exactly in JS (BigInt u64 state;
~5.1M states/s measured in Node, so a full 2^24-state chunk is ~3.3 s; no
WASM needed). It also handles `direct`-coded tensors and partial fetches of
those. `createErgoClient({baseUrl, fetchImpl})` range-fetches only the
header, dictionary/counts, and chunks it needs; an ANS chunk must be
fetched whole to decode any of it (words are consumed from the tail), and
`planLookup()`/`converse()` report the byte cost before fetching.

**Bucket verification:** the Hugging Face bucket was verified public, with
CORS and HTTP Range support, so the page can range-fetch shards directly.
Resolve URLs redirect to signed URLs valid ~1 hour; **no HF token is needed
in (or should be put in) the page**. A live bucket chunk was decoded
end-to-end as evidence, in addition to the fixture tests.

**`converseErgo` is bounded lookup, not inference.**
`autumn-connectors.js` exposes admin-only `converseErgo(allocation, options)`:
grammar allocation in, decoded `.s64c` index entries out, bounded by
`maxTensors` / `maxStatesPerTensor` / `sampleStates`, delegating to
`Shell64Decoder.createErgoClient`. It inspects/looks up model states on
demand; it does not run the model or generate text. Full in-browser
inference remains out of scope.

**Test evidence:** `node tests/test-shell64-decoder.js` — 13 tests pass,
including byte-for-byte decode of every tensor in the constriction fixture
(`tests/fixtures/sample.s64c` + `expected.json`, regenerable via
`generate_fixture.py`), ANS round-trips/corruption detection, range-client
behaviour (including refusing a server that ignores Range),
`planLookup`/`converse`, and the `converseErgo` admin gate. Note: the binary
fixture may not travel through the GitHub connector's UTF-8 snapshot push;
regenerate it with `generate_fixture.py` if absent.

## Tool Radian alignment status

Phase 2 aligned `js/shell64-native.js` + regenerated seed (56 entries:
grammar 22 / punctuation 19 / sequence 15; chunk checksums `50929472` /
`2f437359` / `75b2e61b`; 26 tests) to leatr-ash `Training/radian/SPEC.md`
§3 + `ash-radian.js`: state grammar `<tool>[f]<kind><angle>`, sign in kind,
unsigned magnitude ≤45.0°, integer `mag` at precision 1–6, seed table,
truncated mean-angle assignment, field mean, 63 checkpoints
(7 tools × 3 shells × 3 FRP), sigma/emotion context, and condensation with
count/src/separation — as detailed under "Native shell64 chunks" above.

**Google Docs (now read):** the 2026-10-18 "LEATR Lead Edge Ash Tree
Reflex" doc confirms the repo core (tool order/letters, kinds, ±45° cap,
sharing/precision, 63 checkpoints, neutral-adds-nothing, field mean).
Extensions it adds, **pending adoption**: trigram condensity (training =
counting state trigrams; reflex repair ranks by trigram commonness), the
shell-order split (gate traversal GEO→MAR→AERO vs angle weighting
AERO>MAR>GEO — document both, not a contradiction), and an emotion gate
(buoyancy/FRP boundary check before emotion access; ~21-label taxonomy vs
the 26-entry table). Also noted: `db-` and sigma have no Google-doc
counterpart (repo-only, keep but don't claim doc backing).

**radicaldeepscale.com (now read):** confirms the spec essentially
verbatim (state grammar, kinds, field, 63 checkpoints, FRP, sigma/emotion,
mean angle). Conflicts C1–C10 need **user rulings** before alignment
changes; the load-bearing ones: **Pendulum** (C2: BRPN "p" = Performance vs
Pendulum/context-momentum, with cogency formula + 0.22 buckle threshold),
**operative order** (C4: definition path shells→FRP→sigma/emotion vs Neuron
Standard Path-2 Angle→Context→63→Shells→Field), **seven-level angle** (C6:
Shell 64 record angle from reflex depth, seven levels across 45°, vs
tenth-degree mean assignment), and **Furrow 64** (Shell 64's pair on the
maze shell — what it stores/how it interoperates is unspecified). Minor:
C1 Maritime vs Fluid naming, C3 shell-order presentation, C5 Hammer vs
Hammer/Rock, C7 Ariel NPU core count / FRP↔shell mapping scope, C8 kind
notation, C9 grammar example tagging, C10 journal-only learning. Nothing
above silently resolves these; they are pending alignment items.

## In-app requests (admin-gated where noted)

`AutumnRequests.request(text)` and the connector panel request box accept:
`help`, `connectors list`, `grammar allocate <text>`, `grammar check <text>`,
`shell64 status`, `connector ergo status`, `connector ergo connect`
(signed-in), `connector transmute`. Admin-only (GitHub admin account,
`window.AUTUMN_ADMIN_USERNAME`, default `dartsolarpunk`): `shell64 build`,
`shell64 assemble`, `connector ergo inspect`, model-file handling. The gate
is UI/request-level, not server-side enforcement.

## Tests

`node tests/test-grammar-reference.js` (14 checks),
`node tests/test-shell64-native.js` (26 tests: container/assemble plus
Tool Radian parse/format round-trip, worked example, sign validation,
field mean, 63 checkpoints, condensation), and
`node tests/test-shell64-decoder.js` (13 tests, above), no dependencies.
All three suites pass.
