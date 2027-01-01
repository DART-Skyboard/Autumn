# Documentation conflicts C1–C10 — rulings sheet

Status: **all ten awaiting user rulings** (2027-01-01). Nothing in
code silently resolves these; the "operative today" column is what
the current implementation does so behaviour is predictable until a
ruling lands. Sources: `docs/GRAMMAR_SHELL64_CONNECTORS.md`
(alignment status), leatr-ash `Training/radian/SPEC.md` §3,
`ash-radian.js`, Ariel `templates/leatr.html`, radicaldeepscale.com,
and the 2026-10-18 Google Doc. Admin list: Shell64 Console command
`conflicts` (data: `AutumnConnectors.docConflicts()`).

| ID | Conflict | Operative today | Ruling |
|----|----------|-----------------|--------|
| C1 | Middle shell named **Maritime** vs **Fluid** | Maritime | pending |
| C2 | **Pendulum**: BRPN "p" = **Performance** (FRP) vs **Pendulum / context-momentum**, with cogency formula + 0.22 buckle threshold | Performance (FRP); no pendulum/cogency in code | pending |
| C3 | **Shell-order presentation**: hierarchy AERO→MAR→GEO vs contact/gate traversal GEO→MAR→AERO | Both documented as distinct (hierarchy/weighting AERO>MAR>GEO; gate traversal GEO→MAR→AERO) | pending |
| C4 | **Operative order**: definition path shells→FRP→sigma/emotion→tools→math→physics→photosynthesis→senses vs Neuron Standard Path-2 Angle→Context→63→Shells→Field | Definition path (SPEC §3.5) | pending |
| C5 | Tool `h` named **Hammer** vs **Hammer/Rock** (Rock optional at position 4) | Hammer/Rock | pending |
| C6 | **Seven-level angle**: Shell 64 record angle from reflex depth, seven levels across 45°, vs tenth-degree mean assignment (integer tenths, 1–6 decimals for separation) | Integer tenths, truncated mean, ≤6 decimals | pending |
| C7 | **Ariel NPU core count** and FRP↔shell mapping scope | 7 tools × 3 shells × 3 FRP = 63 checkpoints | pending |
| C8 | **Kind notation**: `d°−/d°+/db°` vs `d-/d+/db/db-`; signed angle (SPEC §3.4) vs sign-in-kind + unsigned magnitude (code/contract) | Sign in kind, unsigned magnitude, `db-` included, neutral `d` = 0.0 only | pending |
| C9 | **Grammar example tagging**: examples tagged by tool affinity vs by seed-tool state | Affinity and seed tool kept distinct (`tool` vs `seedTool`) | pending |
| C10 | **Journal-only learning** vs native index learning from connectors/interactions until it suffices alone | Native index learns from interactions/connectors; journal is a second, redundant network; autonomous thoughts never write training | pending |

## Related, unnumbered

- **Furrow 64** — Shell 64's pair on the maze shell: what it stores
  and how it interoperates is unspecified. Needs a spec before code.
- **Emotion taxonomy**: 21 labels (grammar engine) vs 26 entries
  (ash-radian table); Google Doc adds an emotion gate
  (buoyancy/FRP boundary check before emotion access). Pending
  adoption alongside C2/C4.
- **Trigram condensity** (Google Doc): training = counting state
  trigrams; reflex repair ranks by trigram commonness. Extension,
  not a contradiction; pending adoption.
- `db-` and sigma have no Google-Doc counterpart (repo-only): kept,
  but not claimed as doc-backed. Covered by C8's ruling.

## How to rule

Reply with the ID and choice (e.g. "C5: Hammer/Rock everywhere",
"C2: adopt Pendulum with cogency"). Each ruling gets recorded here
with its date, the operative column updated, and code aligned in
the same pass — no silent drift.
