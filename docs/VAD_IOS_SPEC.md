# Autumn voice VAD / endpointing — iOS port spec

Web implementation: `js/autumn-vad.js` (+ `css/autumn-vad.css`),
tests `tests/test-vad.js`. Port the same behavior natively;
numbers below are the shipped web values.

## Problem being fixed
Mic picked up at the slightest sound, dropped when voice stopped
(pick-up/drop flicker), interim transcript not visible, final
not reliably sent, reply not spoken back.

## Audio session / capture
- `AVAudioSession` category `.playAndRecord`, mode `.voiceChat`
  (system echo cancellation + noise suppression), options
  `[.defaultToSpeaker, .allowBluetooth]`.
- `AVAudioEngine` input tap, 50 ms frames, compute RMS per frame.
- Keep a 300 ms pre-roll ring buffer of frames; on speech-start,
  prepend pre-roll to the recognizer request so first syllables
  are not clipped (web can only use pre-roll for gating/timing —
  iOS should use it literally).
- One continuous `SFSpeechRecognizer` session per call
  (`shouldReportPartialResults = true`); restart only on
  unexpected end/error with exponential backoff 400 ms → 4 s cap.
  Never restart on interim/final results. `no-speech`/`aborted`
  are normal, not errors. Permission denial surfaces in UI.

## Energy VAD (same math as web `createVad`)
- Calibrate noise floor: mean RMS of first 800 ms.
- Afterwards floor = slow EMA (0.97/0.03) toward quiet frames
  only; never rises during speech.
- Sensitivity presets (multiples of floor, absolute RMS floor,
  silence hangover):
  - low: on 4.5×, off 2.6×, abs 0.045, hangover 1200 ms
  - normal: on 3.2×, off 1.9×, abs 0.028, hangover 1050 ms
  - high: on 2.2×, off 1.45×, abs 0.016, hangover 900 ms
  Persisted setting, selectable in UI (web: CONNECTORS → Voice
  audio → Mic sensitivity; default normal).
- Hysteresis: start above ON, end below OFF.
- Minimum speech 180 ms above ON before speech-start (clicks /
  brief noises rejected).
- Speech-end after hangover ms continuously below OFF; pauses
  shorter than hangover keep the utterance open.

## Endpointing / transcript loop
- Interim (partial) transcript visible live: composer field,
  transcript pill, live-orb transcript. Stable UI — status
  follows user intent (in-call/muted), not recognizer churn.
- Accumulate finals + current interim; finalize once when:
  no new result for hangover ms AND VAD not speaking.
  Interim-only (no final) waits one extra hangover, then sends
  what was heard rather than losing it.
- Drop noise transcripts: empty/punctuation-only, single filler
  (uh/um/hmm…) or ≤2 chars without sustained speech energy.
- Finalized utterance sent once as a user message through the
  unified call queue → operate() path (same as typed/attachment).

## Echo suppression + barge-in while TTS speaks
- Keep reference text of what Autumn is currently speaking.
- Transcript word-overlap with spoken text ≥ 0.6 ⇒ echo,
  suppress (never send, never stop TTS).
- Non-echo transcript while speaking: run barge-in intent
  decision (stop/correction/question/urgency/command =
  immediate ⇒ stop TTS, answer, resume remainder with bridge;
  addition/statement/greeting = fold into context).
- `.voiceChat` AEC helps but does not replace the echo guard.

## Talk-back reliability
- On call start (user gesture): activate audio session, prime
  `AVSpeechSynthesizer`, force spoken replies on for the call,
  restore prior setting at hang-up.
- Reply text rendered in chat == text spoken; sentence-chunked
  (≤180 chars) so long replies do not cut off; best ranked
  voice; errors surfaced in UI, never silent.

## Acceptance checks (mirror web tests)
Calibration + click rejection; sustained speech starts; pause
inside hangover held; speech-end after hangover; interim
visible, no restart churn; final sent once after hangover;
echo suppressed; barge dispatched + TTS stopped; mic-blocked
error surfaced; sensitivity persists.
