# Grammar reference, connectors, and native shell64

Sequence: grammar first, then connectors. Ash Tree Reflex connects only to
shell64 files; Ergo is one connector, not the core.

## Load order (add to index.html after autumn-nlp.js, before/around the grammar engine)

```html
<script src="js/autumn-grammar-reference.js"></script>
<script src="js/shell64-native.js"></script>
<script src="js/shell64-learn.js"></script>
<script src="js/autumn-requests.js"></script>
<script src="js/shell64-decoder.js"></script>
<script src="js/autumn-connectors.js"></script>
```

All six are self-mounting classic scripts with off-switches
(`window.AUTUMN_GRAMMAR_REFERENCE=false`, `window.AUTUMN_CONNECTORS=false`).
The grammar reference attaches to `AutumnGrammarEngine.grammarReference` when
the engine appears and can fill missing keys in the existing
`nlp/grammar-dictionary.json` schema via `mergeIntoGrammarDict(dict)` without
overwriting existing values. Core grammar allocation is fully local/static:
`AutumnGrammarReference.allocate(prompt)` annotates every character (class,
name, role, tool, shell), token (type, POS, grammatical role), sentence
(type, terminator, subject/predicate/object), punctuation roles, order, and
grammar intent/tense — including voice-transcript input with fillers and no
punctuation. (`index.html` is wired with these tags on main, merge `2ec1cb8`.)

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
(signed-in), `connector transmute`, `shell64 learn status`, `shell64 operate <text>`. Admin-only (GitHub admin account,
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

## Native learning loop — the shell64 socket (`js/shell64-learn.js`)

shell64 is the socket between the neural network (Ash Tree Reflex) and
the index file, and a bay storing that index: the LLM by Tool Radian
rules, built from everything learned and stored in the native index
just like a weight file — except the states are variables and degrees.
It is both the tool that creates its own index method of indexing a
file by Tool Radian rules, and the operator that allocates data,
researches/analyzes via connectors and libraries, and posts back to
the requester. The learning loop closes both halves:

- **Operator:** `Shell64Learn.operate(prompt, opts)` allocates the
  prompt (grammar reference), researches via connectors (Ergo converse,
  admin-gated, degrading gracefully) or injected research callbacks,
  responds via an injected composer, then feeds allocation + research
  + response back into the index. Hooks also wrap
  `AutumnConnectors.converseErgo/inspectErgoHeader/connectErgo/
  buildNative/assembleNative` and `AutumnRequests.request`, and any app
  surface can post `window.dispatchEvent(new CustomEvent(
  'shell64:interaction', {detail: {type, payload}}))`.
- **Socket intake adapters** — all sources condense through the same
  Tool Radian pipeline (`learnSource({type, payload})`,
  `registerAdapter(type, fn)` to extend): `prompt`, `connector`/`ergo`,
  `research`/`web`, `document`/`book`/`library` (text), `media`/`image`/
  `audio`/`video` (metadata + transcript/caption where the app supports
  it; raw media bytes never enter the index), and `game`/`server`/
  `sensory`/`robotic` structured events.
- **Indexing:** interactions condense into learned chunks
  (`chunk-learned-<kind>-NNNN`, kinds grammar/lexicon/rule/state),
  separate from and never mutating seed chunks or CORE_COGNITION.
  Dedupe is by entry key; repeats merge by count-weighted truncated
  mean angle (exact accumulator in `value.learn`), field entries
  dedupe by exact members, and observations matching a seed key merge
  against the seed angle without touching the seed. Learned chunks are
  checksummed/manifest-listed and assemble with the seed into the
  large native file (`shell64 learn assemble`).
- **Consent/persistence:** structural condensed states only by default
  (hashes, counts, grammar structure — no raw prompt/response text),
  matching the SigmaAnalytics posture. Raw-text condensation requires
  explicit opt-in (`window.AUTUMN_SHELL64_LEARN_CONTENT = true` or
  admin `setContentEnabled(true)`); learning off via
  `window.AUTUMN_SHELL64_LEARN = false`. Accumulation is local
  (localStorage `autumn.shell64.learned.v1:<user|guest>`); general
  users' learning stays local. Admin-only `shell64 learn sync` pushes
  learned chunks + manifest to private `DART-Skyboard/leatr-ash` under
  `ashtree/shell64-native/learned/` via the signed-in GitHub account.
- **Requests/panel:** `shell64 learn status` (guest), admin
  `shell64 learn sync`, `shell64 learn assemble`, `shell64 operate
  <text>`; the Native Shell64 connector panel shows learned state
  count and admin Learn sync/assemble buttons.

Tests: `node tests/test-shell64-learn.js` (10 tests: condensation,
dedupe/mean update, seed immutability + assemble, Ergo learning,
adapters, consent, persistence, operate cycle, admin gating + stubbed
sync, request routes).

## Ergo connector flow — Connect, Hugging Face, main chat

User flow: open **CONNECTORS** → **Connect** → close the panel → type a
prompt in the main **“Ask Autumn…”** chat.

- **Connect needs no login.** The Ergo bucket is public; Connect fetches
  `shell64/index.json` and stores the manifest. Hugging Face login is
  **optional** and only adds private-bucket access / rate limits:
  - **Sign in with Hugging Face** — OAuth authorization-code + PKCE
    public client (no secret in the page), scopes
    `openid profile read-repos`. `client_id` defaults to the Client ID
    Metadata Document at `https://leatr.xyz/.well-known/oauth-cimd`
    (redirect URI `https://leatr.xyz/`); override with
    `window.AUTUMN_HF_CLIENT_ID` if an HF OAuth app is registered at
    https://huggingface.co/settings/applications/new instead. The
    redirect (`?code=&state=`) is completed on page load and cleaned
    from the address bar. **Unverified live:** HF CORS from the
    leatr.xyz origin and whether `read-repos` covers private buckets —
    if OAuth fails, public Connect and token entry still work.
  - **Connect with token** — paste your own HF access token (ideally
    fine-grained, read-only). Validated via `/api/whoami-v2`, stored
    only in this browser's localStorage, sent only to huggingface.co,
    never committed or logged. **Disconnect** clears token, connection,
    and manifest on this device.
- **Main chat routing.** While Ergo is connected, “Use Ergo in chat” is
  on (panel toggle; `connector ergo chat on|off`, admin), and the admin
  is signed in, chat prompts route through `Shell64Learn.operate()`:
  grammar allocation → `converseErgo` decoded-index lookup (bounded:
  2 tensors, 256 states/tensor) → grammatical reply composed from the
  allocation + decoded Ergo states, labelled
  “Ergo Shell64 (decoded index lookup — not inference)” → interaction
  condensed into the native index. Not connected / toggle off /
  non-admin / attachments: existing Autumn chat is unchanged.
- **Honest boundary.** A chat prompt returns the actual decoded Ergo
  states the allocation points at (tensor, tool/shell/FRP, sample
  states, bytes fetched) — it does **not** generate text. Inference
  frontier, precisely: a tokenizer mapping text ↔ Ergo token ids, a
  forward pass (embeddings, attention, MoE expert routing, norms,
  sampling) executing over decoded `.s64c` weights, and streaming
  chunk decode fast enough to run it (ANS chunks fetch whole,
  ~8–22 MB each). None of that exists yet; nothing here fakes it.

Requests: `connector ergo connect` (guest, public), `connector hf
status`, `connector hf disconnect`, `connector ergo chat on|off`
(admin). Tests: `node tests/test-ergo-connect-chat.js` (7 tests:
public/token/OAuth connect state machine, disconnect, chat gates,
operate+learn end-to-end with stubbed Ergo, request routes).

## Voice/chat parity — microphone, research breadth, talk-back

Typed and spoken prompts take the **same** path. Mic speech-to-text,
system dictation, the live-mode bridge and resubmit all call
`window.handleSend()` directly, so `autumn-connectors.js` wraps
`handleSend` itself (in addition to the Enter/click intercept): when
Ergo chat routing is on, every prompt — typed or voice transcript,
run-ons included — routes through `Shell64Learn.operate()`:
grammar allocate/decipher → research → grammatical compose → learn.
Attachments (detected via the thumbnail tray), toggle off, or
non-admin: the original `handleSend` runs untouched.

**Research breadth.** `researchAll()` consults every connected
resource in-app, in parallel, each degrading to absent offline:
Ergo Shell64 decoded-index lookup (Hugging Face), the native
seed+learned index (`Shell64Learn.queryNative()` — lexicon/rule/
tool-shell states the allocation matches, read-only), and web via
the app's own `fetchWiki`/`fetchDDG`. The reply lists native hits,
quotes the web extract with its URL, and ends with
“Sources used: …” naming only what actually answered.
`operate()` likewise defaults to native + Ergo, with web opt-in
(`{web: true}`), and reports `result.sources`.

**Talk-back.** The spoken reply is the same composed text shown in
chat. In voice mode (mic active) it speaks through the app's
`speak()` so voice/speed/pitch settings apply; otherwise the speaker
toggle governs via `autoReadLastResponse()`, with a
`speechSynthesis` fallback honoring the saved `autumn_voice`
autoRead setting.

Tests: `node tests/test-voice-chat.js` (6 tests: voice transcript
end-to-end, talk-back same-text, typed parity, TTS toggle,
attachment/non-admin fall-through, operate sources).

## Grammar correction + spell checking (local, socket-operated)

Ash Tree corrects before it researches, so the index is operated with
the corrected query. Everything is local and deterministic — no outside
connector: candidates come from the built-in common lexicon in
`js/autumn-grammar-reference.js`, same-origin app assets
(`nlp/english-lexicon.json`, `nlp/corpora-*.json`, loaded by
`loadLexiconAssets()`), and WordNet buckets the app already loaded
(`window.AutumnWordNet._data`, harvested by `harvestWordNet()`).
Ranking: Damerau edit distance, phonetic key, vowel/consonant pattern
transforms, POS/intent context from `allocate()`, common-word rank;
candidate scan is indexed by first letter + phonetic key so it stays
fast at WordNet scale.

- **API:** `AutumnGrammarReference.correct(text)` →
  `{corrected, changed, corrections:[{from,to,rule,detail}], unknown,
  allocation}` (allocation is of the corrected text);
  `spell(word, {pos})` → ranked candidates with rule names;
  `check(text)` = correction + allocation; `vowelPattern(word)`,
  `registerLexicon(data, source)`, `lexiconSize()`.
- **Vowel/consonant rules** (`RULES.spelling`, `SPELLING_RULES`):
  VCe silent e makes the vowel long (make, pine; hoping drops e,
  hopping doubles the consonant to keep the vowel short); two vowels
  together act together/long and quiet a following vowel — in
  *learned* the `ea` digraph + two consonants silence the `-ed` e;
  V+CC+V does not silence the same way; VV+C+e silences the final e;
  plus ie/ei and y→i. `vowelPattern('learned')` →
  skeleton `CVVCCVC`, digraph `ea`, silent e.
- **Grammar correction:** subject–verb agreement (they is → they are;
  he go → he goes; she don't → she doesn't), tense (did you went →
  did you go; have went → have gone; is go → is going), a/an,
  homophones in context (their/there, your/you're, its/it's, to/too,
  then/than, were/where after know), missing apostrophes, repeated
  words, filler removal, voice run-on splitting, capitalization, and
  terminal punctuation (? for interrogatives). Clean text is unchanged.
- **Pipeline:** `Shell64Learn.operate()` corrects first, researches
  Ergo/native/web with the corrected allocation, and condenses each
  correction as a learned **rule state** (`correction:<rule>:<hash>`,
  structural by default — rule + hashes, raw from/to only with content
  learning on), so index operation improves with use. Opt out per call
  with `{correct: false}`. Result carries `correctedPrompt` +
  `correction`.
- **Chat:** replies open with “I read that as: …” (with rule names)
  when correction changed the prompt. Toggle in the CONNECTORS panel
  (“Show ‘I read that as…’ correction note”), via
  `grammar correction notes on|off`, or
  `AutumnConnectors.setCorrectionNotesEnabled(bool)`; correction itself
  always runs.
- **Requests:** `grammar correct <text>`, `grammar spell <word>`,
  `grammar check <text>` (now correction + allocation),
  `grammar correction notes on|off`.

Examples: `she dont know were teh libary is` → “She doesn't know where
the library is.”; `um i went to the store and then i bought milk and
then i came home` → three sentences; `the learnde vowel is silent` →
“The learned vowel is silent.”

Tests: `node tests/test-grammar-correct.js` (8 tests: spell ranking,
silent-e/digraph patterns, lexicon/WordNet registration, agreement/
tense/articles, voice run-ons, operate-with-corrected-query + learned
correction states, request commands, chat note toggle).

## High-quality audio + barge-in

**Free audio sources (researched 2027-01-01, honest limits).** There
is no longer a genuinely free, stable, CORS-enabled hosted neural
TTS API with no key: Hugging Face Inference Providers TTS
(`POST https://router.huggingface.co/v1/audio/speech`, e.g.
`hexgrad/Kokoro-82M`, voice `af_heart`) needs a token **plus HF
credits** — free accounts get no monthly credits, so a free token
alone returns 402. Unofficial Edge TTS only works directly in Edge
and is not a licensed API; no-signup TTS sites are unstable and a
privacy risk for chat text. In-browser neural voices are the real
free upgrade path later: Kitten TTS Nano (~25 MB, Apache-2.0,
developer preview) or Kokoro-82M q8 (~92 MB, Apache-2.0, WebGPU
preferred), downloaded opt-in and cached for offline; Piper works
but carries fork/GPL/per-voice licensing risk.

**Implemented now.** Default speech ranks the device's
`speechSynthesis` voices and picks the best free one: Edge
"Online (Natural)" neural voices first, then Apple
Premium/Enhanced / Natural / Neural, then Chrome Google voices,
known-good names (Aria, Jenny, Samantha…) boosted, eSpeak/compact/
legacy Microsoft David/Zira penalized, language-matched. Replies
are sentence-chunked (≤180 chars) so long answers do not silently
stop (Chrome Google voices cut off ~15 s into one utterance).
CONNECTORS → **Voice audio** shows the best voice found, a picker
(top ranked voices, Auto = highest quality), a **local voices
only** privacy toggle (online neural voices send text to
Microsoft/Google), and a Test voice button. Opt-in **Hugging Face
Kokoro voice** uses the already-connected HF token (stored only in
this browser, sent only to `router.huggingface.co`, never
hardcoded); on 401/402/CORS/network failure it falls back to the
ranked device voice automatically. Speech recognition config
(`recognitionConfig()`): explicit lang, interim results, one
alternative, continuous off with caller restart (Chrome/Edge/
Safari; no Firefox; Chrome recognition is server-based).

**Barge-in / interruption.** Sending a prompt (typed or voice)
while Autumn is thinking, typing, or speaking no longer gets
dropped. She reads it, allocates its grammar/intent, and decides:
explicit **stop** → speech cancelled, no resume; **correction**
(wait / actually / that's wrong), **question**, **urgency**, or
**command** → current speech stops at the sentence boundary, the
interruption is answered immediately, then the unsaid remainder
resumes with “As I was saying — …” (a reply interrupted while
still thinking is held and delivered the same way); **addition**
(also / by the way / when you're done), greeting, or plain
statement → folded into context with an acknowledgement and
processed right after the current delivery. Works for Ergo-routed
chat and for normal chat while she is speaking (resume polls for
the next Autumn message, since normal chat has no completion
hook). Interruptions condense into the native shell64 index like
any other interaction. Live-mode orb (`handleLiveInput`) still has
its own reply path and is not barge-in wired yet.

Tests: `node tests/test-audio-bargein.js` (8 tests: voice ranking
+ local-only, chunking, HF TTS 402 fallback, decision cases,
barge-in resume remainder, fold-in, explicit stop, STT config).
