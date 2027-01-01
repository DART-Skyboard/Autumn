# Intuition / FRAX training-source pipeline

Direction (user, 2027-01-01): Intuition/FRAX is the user's own
image/video generation tool and will have little training of its
own. Connected sources train it. Ergo (via the Hugging Face
connector) does image analysis and concept/content determination.
Generation itself runs through Intuition — Autumn never fakes a
hosted generator.

## Wired in this pass

- Attachment analysis (web canvas + iOS Vision/OCR): palette,
  brightness, saturation, edge density, aspect, OCR text (iOS),
  concept tags (screenshot/photograph, portrait framing, fine
  detail, vivid colour, low light, bright scene, readable text).
- Concepts condense into native shell64 learned index + journal
  (web `learnSource({type:'media'})`, iOS journal observe), and
  Ergo/HF is consulted (public connect; web also bounded decoded
  lookup) so analysis is source-aware, not isolated.
- Replies compose from the analysed material, varied per image.
- **Concept records (wired 2027-01-01):** every attachment analysis
  persists a concept record (`autumn.intuition.conceptRecords.v1`,
  capped at 100, deduped by id) in the schema below, via
  `AutumnConnectors.buildIntuitionConceptRecord` /
  `intuitionConceptRecords()`. `intuitionAdapterParams(record)`
  maps it to Intuition conditioning (palette → colour steering,
  edgeDensity/aspect → structure, concepts/OCR → prompt planning,
  Ergo steering attached) and the hook
  `window.AutumnIntuition.onConceptRecord(record, params)` fires
  when Intuition is present. Generation is explicitly
  `available: false` in the params — no faked generation.

## Pipeline to build next

1. **Concept record schema** (web wired; iOS/shell64-native sync
   still to build):
   `{id, ts, kind, palette[], brightness, saturation, edgeDensity,
   aspect, ocrText, concepts[], ergoSteering{topTool, meanAngle,
   entries}, sourceRefs[]}` stored as learned chunks + journal
   topic `media`, admin-syncable to leatr-ash.
2. **Ergo concept determination**: allocation from OCR/concept
   keywords -> bounded decoded-index lookup -> tool/angle steering
   vector attached to the record (already computed web-side in
   `AutumnAssimilate.ergoSteering`).
3. **Reference retrieval**: concepts query training trees
   (books: art/film/photography; code: animation/video) + library
   index; matched refs attach to the record as training context.
4. **Intuition adapter**: Intuition reads concept records as
   conditioning (palette/structure/cutouts already its steering
   inputs): palette -> colour steering, edgeDensity/aspect ->
   structure, concepts/OCR -> prompt planning via shell64 relay.
   FRAX encodes outputs; concept record id rides in FRAX metadata
   so generated media stays traceable to its training sources.
5. **Feedback loop**: user keeps/discards generated media ->
   record weight adjusts in native index (learn/condense), so the
   tool's effective training grows from connected sources + use,
   exactly the native-index-sufficiency path.
6. **Dataset growth**: bulk-import reference libraries through the
   same analysis (batch concept records), respecting licences;
   datacenter compute only when generation goes mass-scale.

## Honest boundaries

- Ergo lookup is decoded-index steering, not inference; concept
  determination improves as native records accumulate.
- No hosted free generation is wired in, per user direction.
