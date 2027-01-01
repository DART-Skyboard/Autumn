/* Autumn voice-activity detection + endpointing — Muse-call feel.
 *
 * Problem fixed: recognition ran continuous=false and restarted on
 * every onend/onerror (~300ms), so the mic picked up at the
 * slightest sound, dropped the moment voice stopped, and flickered
 * pick-up/drop; any final transcript (including Autumn's own TTS
 * echo) instantly sent and killed her speech; interim text was
 * overwritten/lost and replies often were not spoken.
 *
 * Now: ONE continuous recognition session for the whole call
 * (restart only on unexpected end, exponential backoff), energy
 * VAD from a getUserMedia analyser (echoCancellation /
 * noiseSuppression / autoGainControl) with noise-floor
 * calibration, hysteresis thresholds, minimum-speech duration,
 * pre-roll ring buffer, and a 900–1200ms silence hangover before
 * an utterance finalizes. Brief noises/clicks never become
 * prompts. Interim transcript is visible live in the Listening
 * pill/bar and the live orb — never in the text-only prompt
 * field, which voice bypasses entirely; the finalized utterance is
 * sent once as a user message through the call queue / operate()
 * path. While Autumn speaks, transcripts are echo-checked and
 * suppressed unless they carry barge-in intent (stop / correction
 * / question / urgency / command via connectors
 * decideInterruption). Sensitivity: low | normal | high,
 * persisted, selectable in CONNECTORS → Voice audio.
 *
 * Honest browser limits: SpeechRecognition is Chrome/Edge/Safari
 * only (no Firefox), recognition itself is a browser service and
 * may still auto-end sessions (handled by backoff restart, status
 * stays stable), the energy VAD cannot feed pre-roll audio into
 * SpeechRecognition (pre-roll anchors onset timing/gating here;
 * on iOS AVAudioEngine can use it literally), and if the analyser
 * stream is unavailable we fall back to transcript-only
 * endpointing rather than gating speech out.
 *
 * Node: module.exports exposes the pure VAD/endpoint/echo core.
 */
(function (global) {
  'use strict';

  /* ---------------- pure core (testable) ---------------- */

  var SENSITIVITY = {
    // on/off = multiples of the calibrated noise floor (RMS),
    // abs = absolute RMS floor so a silent room can't hair-trigger.
    low:    { on: 4.5, off: 2.6, abs: 0.045, hangoverMs: 1200 },
    normal: { on: 3.2, off: 1.9, abs: 0.028, hangoverMs: 1050 },
    high:   { on: 2.2, off: 1.45, abs: 0.016, hangoverMs: 900 }
  };

  function sensitivityConfig(name) {
    return SENSITIVITY[name] || SENSITIVITY.normal;
  }

  /* Energy VAD over RMS frames. Feed {rms, now}; returns state.
   * Calibration: first calibrateMs frames set the noise floor;
   * afterwards the floor tracks quiet frames with a slow EMA and
   * never rises during speech. Speech starts only after
   * minSpeechMs above the ON threshold (clicks rejected), ends
   * after hangoverMs below the OFF threshold (hysteresis). */
  function createVad(opts) {
    opts = opts || {};
    var cfg = sensitivityConfig(opts.sensitivity);
    var calibrateMs = opts.calibrateMs != null ? opts.calibrateMs : 800;
    var minSpeechMs = opts.minSpeechMs != null ? opts.minSpeechMs : 180;
    var preRollMs = opts.preRollMs != null ? opts.preRollMs : 300;
    var floor = null, calibStart = null, calibSum = 0, calibN = 0;
    var speaking = false, candidateSince = null, lastAboveOff = 0;
    var speechStartedAt = 0, onsetAt = 0, ring = [];

    function thresholds() {
      var f = floor == null ? 0.01 : floor;
      return {
        on: Math.max(cfg.abs, f * cfg.on),
        off: Math.max(cfg.abs * 0.6, f * cfg.off)
      };
    }
    function push(rms, now) {
      rms = Math.max(0, Number(rms) || 0);
      ring.push({ rms: rms, now: now });
      while (ring.length && now - ring[0].now > preRollMs) ring.shift();
      if (calibStart === null) calibStart = now;
      if (now - calibStart < calibrateMs) {
        calibSum += rms; calibN++;
        floor = calibN ? calibSum / calibN : rms;
        return state(now, 'calibrating');
      }
      if (floor === null) floor = rms;
      var th = thresholds();
      if (!speaking) {
        if (rms >= th.on) {
          if (candidateSince === null) candidateSince = now;
          if (now - candidateSince >= minSpeechMs) {
            speaking = true;
            onsetAt = candidateSince;
            speechStartedAt = now;
            lastAboveOff = now;
            candidateSince = null;
            return state(now, 'speech-start');
          }
        } else {
          candidateSince = null;
          // Track the room: slow EMA toward quiet frames only.
          if (rms < th.off) floor = floor * 0.97 + rms * 0.03;
        }
      } else if (rms >= th.off) {
        lastAboveOff = now;
      } else if (now - lastAboveOff >= cfg.hangoverMs) {
        speaking = false;
        return state(now, 'speech-end');
      }
      return state(now, speaking ? 'speech' : 'quiet');
    }
    function state(now, event) {
      return {
        event: event, speaking: speaking, floor: floor,
        thresholds: thresholds(), onsetAt: onsetAt,
        speechStartedAt: speechStartedAt, lastAboveOff: lastAboveOff,
        hangoverMs: cfg.hangoverMs,
        // Sustained speech recently? (transcript gate)
        speechRecent: speaking ||
          (lastAboveOff > 0 && now - lastAboveOff <= cfg.hangoverMs + 600),
        preRoll: ring.slice()
      };
    }
    return {
      push: push,
      state: function (now) { return state(now || 0, 'state'); },
      setSensitivity: function (name) { cfg = sensitivityConfig(name); },
      reset: function () {
        floor = null; calibStart = null; calibSum = 0; calibN = 0;
        speaking = false; candidateSince = null; lastAboveOff = 0;
        ring = [];
      }
    };
  }

  /* Transcript endpointing: accumulate finals, show interim,
   * finalize once after hangoverMs with no new result and (when
   * the VAD is live) no speech energy. Brief noise transcripts
   * (empty / punctuation / single filler with no sustained
   * speech) are dropped, never sent. */
  var FILLER = /^(uh+|um+|erm+|hmm+|mm+|ah+|oh+|eh+)[.!?…]*$/i;
  function isNoiseTranscript(text, speechRecent) {
    var t = String(text || '').trim();
    if (!t) return true;
    if (!/[a-z0-9]/i.test(t)) return true;
    if (FILLER.test(t) && !speechRecent) return true;
    if (t.length <= 2 && !speechRecent) return true;
    return false;
  }

  function createEndpoint(opts) {
    opts = opts || {};
    var hangoverMs = opts.hangoverMs != null ? opts.hangoverMs : 1050;
    var finals = [], interim = '', lastResultAt = 0, startedAt = 0;
    function text() {
      return (finals.join(' ') + (interim ? ' ' + interim : ''))
        .replace(/\s+/g, ' ').trim();
    }
    return {
      push: function (chunk, isFinal, now) {
        var t = String(chunk || '').trim();
        if (!startedAt) startedAt = now;
        lastResultAt = now;
        if (isFinal) {
          if (t) finals.push(t);
          interim = '';
        } else {
          interim = t;
        }
        return text();
      },
      text: text,
      hasFinal: function () { return finals.length > 0; },
      /* Returns the utterance to send, or null to keep waiting.
       * vadSpeaking=true holds the endpoint open (user mid-
       * sentence pause); speechRecent gates noise transcripts. */
      tick: function (now, vadSpeaking, speechRecent) {
        var t = text();
        if (!t) return null;
        if (vadSpeaking) return null;
        if (now - lastResultAt < hangoverMs) return null;
        // Interim-only with no final: give recognition one extra
        // hangover to commit, then send what we heard (Safari
        // withholds finals) instead of losing the utterance.
        if (!finals.length && now - lastResultAt < hangoverMs * 2) {
          return null;
        }
        this.reset();
        if (isNoiseTranscript(t, speechRecent)) return '';
        return t;
      },
      reset: function () {
        finals = []; interim = ''; lastResultAt = 0; startedAt = 0;
      }
    };
  }

  /* Echo guard: is this transcript (mostly) Autumn's own spoken
   * text coming back through the mic? Word-overlap ratio. */
  function words(s) {
    return String(s || '').toLowerCase()
      .replace(/[^a-z0-9' ]+/g, ' ').split(/\s+/)
      .filter(function (w) { return w.length > 1; });
  }
  function echoRatio(transcript, spokenText) {
    var heard = words(transcript);
    if (!heard.length) return 0;
    var spoken = {};
    words(spokenText).forEach(function (w) { spoken[w] = true; });
    var hit = heard.filter(function (w) { return spoken[w]; }).length;
    return hit / heard.length;
  }
  function isEcho(transcript, spokenText) {
    return echoRatio(transcript, spokenText) >= 0.6;
  }

  /* While Autumn speaks: suppress echo and non-immediate speech;
   * let genuine barge-in intent through. decide = connectors
   * decideInterruption (or compatible). */
  function decideWhileSpeaking(transcript, spokenText, decide) {
    if (isEcho(transcript, spokenText)) {
      return { action: 'suppress', reason: 'echo' };
    }
    var d = decide ? decide(transcript) : { action: 'fold' };
    if (d && d.action === 'immediate') {
      return { action: 'barge', reason: d.reason || 'immediate' };
    }
    // Non-echo user speech while Autumn speaks is NEVER dropped:
    // queue it into the unified prompt queue (mic/recognition stay
    // live through TTS; echo suppression only removes her own voice).
    return { action: 'queue', reason: 'speaking-' +
      ((d && d.reason) || 'fold') };
  }

  /* Mic failure classification — SpeechRecognition error strings
   * and getUserMedia DOMException names mapped to one honest
   * reason the UI can show. 'busy' is the concurrent-capture case
   * (another app/call, e.g. a Muse voice call, holds the mic and
   * the OS/browser refuses a second capture); 'denied' needs a
   * permission change; 'no-device' means nothing to capture from.
   * Sharing note: the web platform has no mic-sharing flag — the
   * sharing-friendly strategy is recognition-first (no
   * getUserMedia grab), then a minimal, processing-free analyser
   * tap, then gentle retry. If the OS still refuses, say so. */
  function classifyMicError(err) {
    var name = '';
    if (err) name = String(err.error || err.name || err || '');
    var table = {
      'not-allowed': ['denied', 'Mic permission denied',
        'Allow microphone access for leatr.xyz (browser site ' +
        'settings / Android app permissions), then tap Retry mic.'],
      'service-not-allowed': ['denied', 'Mic permission denied',
        'Speech service is blocked for this site. Allow mic ' +
        'access for leatr.xyz, then tap Retry mic.'],
      'NotAllowedError': ['denied', 'Mic permission denied',
        'Allow microphone access for leatr.xyz (browser site ' +
        'settings / Android app permissions), then tap Retry mic.'],
      'SecurityError': ['denied', 'Mic permission denied',
        'Allow microphone access for leatr.xyz, then tap Retry mic.'],
      'audio-capture': ['busy', 'Mic busy or unavailable',
        'Another app or call may be using the mic and Android ' +
        'may not share it. Typing still works; Autumn retries ' +
        'automatically when the mic frees up.'],
      'NotReadableError': ['busy', 'Mic busy — in use elsewhere',
        'Another app or call is using the mic and Android may ' +
        'not share it. Typing still works; Autumn retries ' +
        'automatically when the mic frees up.'],
      'AbortError': ['busy', 'Mic busy — in use elsewhere',
        'Capture was interrupted, likely by another app/call. ' +
        'Typing still works; retrying automatically.'],
      'NotFoundError': ['no-device', 'No microphone found',
        'No mic device is available. Connect/enable one, or ' +
        'type to talk.'],
      'OverconstrainedError': ['no-device', 'No microphone found',
        'No mic matches the request. Type to talk, or tap ' +
        'Retry mic after connecting a mic.'],
      'network': ['network', 'Speech service unreachable',
        'Recognition needs network here. Typing still works; ' +
        'retrying automatically.'],
      'language-not-supported': ['unsupported',
        'Speech recognition unsupported',
        'This browser cannot do speech recognition here. ' +
        'Type to talk.'],
      'unsupported': ['unsupported', 'Speech recognition unsupported',
        'Use Chrome/Edge/Safari for voice, or type to talk.']
    };
    var row = table[name];
    if (!row) {
      if (name === 'no-speech' || name === 'aborted') {
        return { kind: 'transient', label: '', hint: '',
                 retryable: true, autoRetry: true, raw: name };
      }
      return { kind: 'unknown', label: 'Mic unavailable',
        hint: 'Typing still works. Tap Retry mic to try again.',
        retryable: true, autoRetry: true, raw: name };
    }
    return { kind: row[0], label: row[1], hint: row[2],
      retryable: row[0] !== 'unsupported',
      autoRetry: row[0] === 'busy' || row[0] === 'network' ||
        row[0] === 'no-device',
      raw: name };
  }

  var api = {
    classifyMicError: classifyMicError,
    SENSITIVITY: SENSITIVITY,
    sensitivityConfig: sensitivityConfig,
    createVad: createVad,
    createEndpoint: createEndpoint,
    isNoiseTranscript: isNoiseTranscript,
    echoRatio: echoRatio,
    isEcho: isEcho,
    decideWhileSpeaking: decideWhileSpeaking
  };
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  if (!global || typeof document === 'undefined') return;
  if (global.AUTUMN_VAD === false) return;

  /* ---------------- browser layer ---------------- */

  var SETTINGS_KEY = 'autumn.vad.v1';
  function settings() {
    try {
      var v = JSON.parse(global.localStorage.getItem(SETTINGS_KEY) ||
        '{}');
      return { sensitivity: SENSITIVITY[v.sensitivity]
        ? v.sensitivity : 'normal' };
    } catch (e) { return { sensitivity: 'normal' }; }
  }
  function setSensitivity(name) {
    if (!SENSITIVITY[name]) name = 'normal';
    try {
      global.localStorage.setItem(SETTINGS_KEY,
        JSON.stringify({ sensitivity: name }));
    } catch (e) { /* private mode */ }
    vad.setSensitivity(name);
    endpoint = createEndpoint({
      hangoverMs: sensitivityConfig(name).hangoverMs });
    return name;
  }
  api.settings = settings;
  api.setSensitivity = setSensitivity;

  var vad = createVad({ sensitivity: settings().sensitivity });
  var endpoint = createEndpoint({
    hangoverMs: sensitivityConfig(settings().sensitivity).hangoverMs });
  var session = {
    running: false, // recognition session believed live
    wantListening: false,
    restartTimer: null, backoffMs: 400,
    stream: null, audioCtx: null, analyser: null, frameTimer: null,
    vadLive: false, lastError: '', suppressed: 0, sent: 0,
    micState: 'unknown', micError: null, analyserError: null,
    retryTimer: null, lastRetryAt: 0, analyserTimer: null
  };

  function setMicState(info) {
    session.micError = info && info.kind !== 'transient'
      ? info : session.micError;
    session.micState = info ? info.kind : 'ok';
    if (!info) session.micError = null;
    try {
      if (global.AutumnCall && global.AutumnCall.setMicState) {
        global.AutumnCall.setMicState(session.micState,
          session.micError);
      }
    } catch (e) { /* call bar syncs by poll too */ }
    if (api.onMicState) {
      try { api.onMicState(session.micState, session.micError); }
      catch (e) { /* listener only */ }
    }
  }
  api.session = session;
  api.vad = vad;

  function $(id) { return document.getElementById(id); }
  function voice() { return global.Voice || null; }
  function callActive() {
    try {
      return !!(global.AutumnCall && global.AutumnCall.state().active);
    } catch (e) { return false; }
  }
  function autumnSpeaking() {
    var v = voice();
    if (v && v.speaking) return true;
    try {
      var c = global.AutumnConnectors;
      if (c && c.deliveryState && c.deliveryState().phase ===
          'speaking') return true;
      if (global.speechSynthesis && global.speechSynthesis.speaking) {
        return true;
      }
    } catch (e) { /* ignore */ }
    return false;
  }
  function spokenText() {
    try {
      var c = global.AutumnConnectors;
      if (c && c.spokenText) return c.spokenText();
      if (c && c.deliveryState) return c.deliveryState().replyText || '';
    } catch (e) { /* ignore */ }
    var v = voice();
    return (v && v._currentSentences)
      ? v._currentSentences.join(' ') : '';
  }

  /* Live transcript pill: what Autumn hears, as you say it.
   * Stable — created once, text updates only, no flicker. */
  var pill = null;
  function showTranscript(text, kind) {
    if (!pill) {
      pill = document.createElement('div');
      pill.id = 'aut-vad-transcript';
      pill.setAttribute('role', 'status');
      pill.setAttribute('aria-live', 'polite');
      document.body.appendChild(pill);
    }
    pill.dataset.kind = kind || 'interim';
    pill.textContent = text ? ('🎙 ' + text) : '';
    pill.hidden = !text;
  }
  function showError(msg) {
    session.lastError = msg;
    showTranscript(msg, 'error');
    if (global.console) console.warn('[autumn-vad] ' + msg);
  }

  function reflectInterim(text) {
    // Prompt field is text-only: interim shows in pill/orb only.
    var live = $('live-transcript');
    if (live) live.textContent = text;
    showTranscript(text, 'interim');
  }

  function dispatchUtterance(text) {
    session.sent++;
    showTranscript(text, 'final');
    // Voice final posts directly via the unified queue / override
    // send; the composer and any typed draft are never touched.
    if (callActive() && global.AutumnCall.enqueue) {
      global.AutumnCall.enqueue('voice', text, {});
      return;
    }
    var v = voice();
    if (v && v.liveMode && typeof global.handleLiveInput === 'function') {
      global.handleLiveInput(text);
    } else if (typeof global.handleSend === 'function') {
      global.handleSend(text);
    }
  }

  function endpointTick() {
    var now = Date.now();
    var st = vad.state(now);
    var out = endpoint.tick(now,
      session.vadLive && st.speaking,
      !session.vadLive || st.speechRecent);
    if (out === null) return;
    if (!out) { // noise: clear interim quietly, keep listening
      session.suppressed++;
      reflectInterim('');
      return;
    }
    if (autumnSpeaking()) {
      var c = global.AutumnConnectors;
      var decision = decideWhileSpeaking(out, spokenText(),
        c && c.decideInterruption
          ? function (t) {
              return c.decideInterruption(t, c.deliveryState());
            }
          : null);
      if (decision.action === 'suppress') {
        session.suppressed++;
        reflectInterim('');
        return;
      }
      // Genuine barge-in: stop legacy TTS; connectors delivery
      // path stops/resumes its own speech on dispatch.
      try {
        if (typeof global.stopSpeaking === 'function') {
          global.stopSpeaking();
        }
      } catch (e) { /* ignore */ }
    }
    dispatchUtterance(out);
  }

  function onResult(e) {
    session.backoffMs = 400; // healthy session resets backoff
    var now = Date.now();
    for (var i = e.resultIndex; i < e.results.length; i++) {
      var r = e.results[i];
      var t = r[0] && r[0].transcript;
      if (t == null) continue;
      reflectInterim(endpoint.push(t, !!r.isFinal, now));
    }
    // No restart, no instant send: endpointTick finalizes after
    // the silence hangover.
  }

  function scheduleRestart() {
    if (!session.wantListening || session.restartTimer) return;
    if (session.micState === 'denied' ||
        session.micState === 'unsupported') return;
    var delay = session.backoffMs;
    /* Busy mic (concurrent call): back off to a gentle 15s
     * probe so sharing, when the OS allows it again, resumes
     * on its own without contending with the other call. */
    var cap = session.micState === 'busy' ? 15000 : 4000;
    session.backoffMs = Math.min(session.backoffMs * 2, cap);
    session.restartTimer = setTimeout(function () {
      session.restartTimer = null;
      startSession();
    }, delay);
  }

  function ensureRecognition() {
    var SR = global.SpeechRecognition || global.webkitSpeechRecognition;
    if (!SR) return null;
    var v = voice();
    if (!v) return null;
    if (!v.recognition) {
      try { v.recognition = new SR(); } catch (e) { return null; }
    }
    var rec = v.recognition;
    rec.continuous = true;      // one session for the whole call
    rec.interimResults = true;
    rec.maxAlternatives = 1;
    rec.lang = v.sttLang || 'en-US';
    rec.onresult = onResult;
    rec.onstart = function () {
      session.running = true;
      session.backoffMs = 400;
      setMicState(null); // recognition live: mic is ours/shared
      var vi = $('voice-indicator');
      if (vi) vi.classList.add('show');
      /* Sharing ladder step 2, only after recognition is live:
       * a minimal analyser tap. If it is refused (busy), SR
       * keeps working transcript-only — never kill voice for VAD. */
      scheduleAnalyser(600);
    };
    rec.onend = function () {
      session.running = false;
      var vv = voice();
      if (vv) vv.isListening = false;
      // Stable UI: recording affordance follows user intent
      // (Voice.active), not session churn.
      if (!session.wantListening) {
        var mb = $('mic-btn');
        if (mb) mb.classList.remove('recording');
        var vi = $('voice-indicator');
        if (vi) vi.classList.remove('show');
        return;
      }
      if (session.micState === 'denied' ||
          session.micState === 'unsupported') {
        return; // wait for Retry mic / permission change / focus
      }
      scheduleRestart(); // browser auto-ended; resume quietly
    };
    rec.onerror = function (e) {
      var err = (e && e.error) || 'unknown';
      if (err === 'no-speech' || err === 'aborted') return; // normal
      var info = classifyMicError(err);
      setMicState(info);
      showError(info.label + ' — ' + info.hint);
      if (info.kind === 'denied' || info.kind === 'unsupported') {
        /* Keep wantListening + call alive so a permission fix,
         * focus return, or Retry mic revives voice; just stop
         * the restart loop (onend checks micState). Typing and
         * spoken replies continue meanwhile. */
        return;
      }
      /* busy/network/no-device: gentle periodic retry (onend
       * also schedules; scheduleRestart is timer-guarded and
       * backs off to 15s so we never hammer a busy mic). */
      scheduleRestart();
    };
    return rec;
  }

  function startSession() {
    if (!session.wantListening || session.running) return true;
    var rec = ensureRecognition();
    if (!rec) {
      var info = classifyMicError('unsupported');
      setMicState(info);
      showError(info.label + ' — ' + info.hint);
      return false;
    }
    try {
      rec.lang = (voice() && voice().sttLang) || 'en-US';
      rec.start();
      session.running = true;
      var v = voice();
      if (v) v.isListening = true;
      return true;
    } catch (e) {
      // InvalidStateError = already running; anything else backs off.
      if (e && e.name === 'InvalidStateError') {
        session.running = true;
        return true;
      }
      scheduleRestart();
      return false;
    }
  }

  /* Energy VAD stream — sharing-friendly ladder, tried only
   * after SpeechRecognition is live (recognition-first: SR alone
   * is the most shareable capture; a second getUserMedia grab
   * is what can collide with another call). Ladder: (1) raw
   * audio, all processing OFF (echoCancellation/noiseSuppression/
   * autoGainControl can force exclusive/voice-call audio mode
   * on Android), (2) plain {audio:true}. Any refusal (busy /
   * denied / no-device) = transcript-only endpointing, never a
   * dead mic, and the reason is recorded for the UI. */
  var ANALYSER_LADDER = [
    { audio: { echoCancellation: false, noiseSuppression: false,
               autoGainControl: false } },
    { audio: true }
  ];
  function scheduleAnalyser(delayMs) {
    if (session.stream || session.analyserTimer) return;
    session.analyserTimer = setTimeout(function () {
      session.analyserTimer = null;
      if (session.wantListening) startAnalyser();
    }, delayMs || 0);
  }
  function startAnalyser(step) {
    if (session.stream || typeof navigator === 'undefined' ||
        !navigator.mediaDevices ||
        !navigator.mediaDevices.getUserMedia) return;
    step = step || 0;
    if (step >= ANALYSER_LADDER.length) return;
    navigator.mediaDevices.getUserMedia(ANALYSER_LADDER[step])
    .then(function (stream) {
      if (!session.wantListening) {
        stream.getTracks().forEach(function (t) { t.stop(); });
        return;
      }
      session.stream = stream;
      var AC = global.AudioContext || global.webkitAudioContext;
      if (!AC) return;
      session.audioCtx = new AC();
      var src = session.audioCtx.createMediaStreamSource(stream);
      session.analyser = session.audioCtx.createAnalyser();
      session.analyser.fftSize = 1024;
      src.connect(session.analyser);
      session.vadLive = true;
      vad.reset();
      var buf = new Float32Array(session.analyser.fftSize);
      session.frameTimer = setInterval(function () {
        if (!session.analyser) return;
        session.analyser.getFloatTimeDomainData(buf);
        var sum = 0;
        for (var i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
        vad.push(Math.sqrt(sum / buf.length), Date.now());
        endpointTick();
      }, 50);
    }).catch(function (err) {
      session.vadLive = false; // transcript-only fallback
      session.analyserError = classifyMicError(err);
      if (step + 1 < ANALYSER_LADDER.length) {
        startAnalyser(step + 1); // next, simpler rung
      }
      /* SR still running = voice still works; do not downgrade
       * micState for an analyser-only refusal. If SR is also
       * down, its error already set the honest reason. */
    });
  }
  function stopAnalyser() {
    if (session.frameTimer) clearInterval(session.frameTimer);
    session.frameTimer = null;
    if (session.stream) {
      session.stream.getTracks().forEach(function (t) { t.stop(); });
    }
    session.stream = null;
    session.analyser = null;
    session.vadLive = false;
    if (session.audioCtx) {
      try { session.audioCtx.close(); } catch (e) { /* */ }
      session.audioCtx = null;
    }
  }

  /* Endpoint ticker also runs without an analyser. */
  var tickTimer = setInterval(function () {
    if (session.wantListening && !session.vadLive) endpointTick();
    // Teardown if the call/mic was switched off elsewhere.
    var v = voice();
    if (session.wantListening && v && !v.active && !callActive()) {
      stopListening();
    }
  }, 120);
  if (tickTimer && tickTimer.unref) tickTimer.unref();

  function startListening() {
    session.wantListening = true;
    session.backoffMs = 400;
    var mb = $('mic-btn');
    if (mb) mb.classList.add('recording');
    /* Recognition FIRST, no getUserMedia grab: the most
     * shareable path when another call holds the mic. The
     * analyser ladder starts from rec.onstart. */
    return startSession();
  }
  /* Manual Retry mic: fresh attempt now, call/typing untouched. */
  function retryMic() {
    session.wantListening = true;
    session.backoffMs = 400;
    session.lastRetryAt = Date.now();
    if (session.restartTimer) clearTimeout(session.restartTimer);
    session.restartTimer = null;
    if (session.micState !== 'ok') setMicState(null);
    session.micState = 'unknown';
    var ok = startSession();
    if (session.running) scheduleAnalyser(600);
    return ok;
  }
  /* Auto-retry when the mic may have freed: another call ended
   * (focus/visibility return), device plugged in, or permission
   * granted. Throttled; only while the user wants listening and
   * recognition is down. Never ends the call. */
  function maybeAutoRetry() {
    if (!session.wantListening || session.running) return;
    if (session.micState === 'unsupported') return;
    var now = Date.now();
    if (now - session.lastRetryAt < 3000) return;
    session.lastRetryAt = now;
    if (session.restartTimer) clearTimeout(session.restartTimer);
    session.restartTimer = null;
    session.backoffMs = 400;
    startSession();
  }
  function installAutoRetry() {
    try {
      if (typeof document !== 'undefined' &&
          document.addEventListener) {
        document.addEventListener('visibilitychange', function () {
          if (!document.hidden) maybeAutoRetry();
        });
      }
    } catch (e) { /* best effort */ }
    try {
      if (global.addEventListener) {
        global.addEventListener('focus', maybeAutoRetry);
      }
    } catch (e) { /* best effort */ }
    try {
      var md = typeof navigator !== 'undefined' &&
        navigator.mediaDevices;
      if (md && md.addEventListener) {
        md.addEventListener('devicechange', maybeAutoRetry);
      }
      if (typeof navigator !== 'undefined' &&
          navigator.permissions && navigator.permissions.query) {
        navigator.permissions.query({ name: 'microphone' })
          .then(function (st) {
            if (st) st.onchange = maybeAutoRetry;
          }).catch(function () { /* unsupported query */ });
      }
    } catch (e) { /* best effort */ }
  }
  function stopListening() {
    session.wantListening = false;
    if (session.restartTimer) clearTimeout(session.restartTimer);
    session.restartTimer = null;
    if (session.analyserTimer) clearTimeout(session.analyserTimer);
    session.analyserTimer = null;
    endpoint.reset();
    showTranscript('', 'interim');
    stopAnalyser();
    var v = voice();
    try { if (v && v.recognition) v.recognition.stop(); }
    catch (e) { /* ignore */ }
    session.running = false;
    if (v) v.isListening = false;
  }
  api.startListening = startListening;
  api.stopListening = stopListening;
  api.retryMic = retryMic;
  api.maybeAutoRetry = maybeAutoRetry;

  /* Take over the legacy STT entry points (inline index.html):
   * same names, stable behavior. toggleMicMode keeps its UX. */
  function install() {
    global.initSTT = function () { ensureRecognition(); };
    global.restartListeningIfActive = function () {
      var v = voice();
      if (v && v.active) startListening();
    };
    global.toggleMicMode = function () {
      var v = voice();
      if (!v) return;
      var mb = $('mic-btn');
      var vi = $('voice-indicator');
      if (v.active) {
        v.active = false;
        stopListening();
        if (mb) mb.classList.remove('recording');
        if (vi) vi.classList.remove('show');
      } else {
        v.active = true;
        if (mb) mb.classList.add('recording');
        startListening();
      }
    };
    ensureRecognition();
    installAutoRetry();
    return true;
  }
  api.install = install;
  global.AutumnVad = api;

  var tries = 0;
  (function poll() {
    if (voice() || tries++ >= 40) { install(); return; }
    setTimeout(poll, 250);
  })();
})(typeof window !== 'undefined' ? window :
  (typeof globalThis !== 'undefined' ? globalThis : null));
