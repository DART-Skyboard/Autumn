# Assimilation + training-tree sync — iOS port spec
Web: js/autumn-assimilate.js + data/library-index.json (v=20270101i).
Port to Autumn-iOS (IntentRouting.swift companion Assimilation.swift):
1. Bundle library-index.json (3,159 refs: books tree grammar-categories
   50 catalogs/1,097 refs; code tree script-reference-types 75/1,803;
   grammar 11/259; 14 samples; coderef lang_syntax 10 langs, tldr 1,998).
2. Topic packs + retrieve(): keywords, pack match, rank/dedupe sentences
   from packs, journal entries, native hits, Ergo samples, web extracts,
   library refs/samples; reject disambiguation/adaptation/wrong-sense.
3. compose(): story/poem/joke from pack or woven retrieved sentences;
   factual/definition = top ranked grammatical sentences (sky=Rayleigh).
4. Dynamic sync: on launch fetch leatr.xyz/data/library-index.json,
   cache, diff refs, condense new into journal+native; admin GitHub
   token additionally checks leatr-ash Training tree catalog shas and
   merges changed catalogs. Research always reads freshest cache.
5. Recap: followup phrasings incl. "What was that about?"/"Recap";
   derive hero/gift/topic from actual last story; never deflect when
   a story exists in chat.
6. Condense every interaction back journal + native learned (existing
   operate/learn path); provenance debug-only, conversation-only UI.

## Update 2027-01-01 (web v=20270101j) — port these too
- Grammar correction: code terms (loop, python, function, variable, iterable, syntax, ...) are lexicon words and are never spell-corrected; in code context unknown identifiers are left alone (fixes loop->look).
- Code questions: detect language (python/javascript) + construct (for/while loop, function, if/else, list, dict, variable); retrieve matching numbered section from coderef samples in library index (code tree), compose intro prose + fenced example + closing; built-in examples as fallback.
- Factual synthesis: strip parentheticals/pronunciation/citations from retrieved sentences, reject truncated fragments (ending and/or/ellipsis), salvage truncated extract tails by closing last complete clause, cap by whole sentences (max 3 / ~430 chars), conversational closing for web-sourced answers. No raw recital, no truncation.
- Story splice: fact introduced with "Everyone there knew the old truth of the place." and hero short-name from "named X".
