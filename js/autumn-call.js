/* Autumn call mode — Muse-style simultaneous voice + text.
 *
 * One persistent call: start once, then talk, type, and attach
 * images in any mix while Autumn keeps speaking replies. A compact
 * call bar (mute / expand / hang up) stays on screen; expanding
 * shows the live orb as a floating panel instead of a fullscreen
 * takeover, so the composer and attachments stay usable. Typed
 * sends never end the call; only hang-up does.
 *
 * Unified input queue: voice transcripts (mic STT + live orb),
 * typed prompts, and attachment sends all enter one ordered queue
 * and dispatch through the existing window.handleSend path — which
 * autumn-connectors.js already wraps for operate() routing and
 * barge-in intent handling. While Autumn is thinking/speaking, an
 * immediate-intent prompt (stop / correction / question / urgency /
 * command, per AutumnConnectors.decideInterruption) dispatches at
 * once so barge-in answers it and resumes; a fold-intent prompt is
 * held in queue order and dispatched when delivery goes idle, so
 * nothing is lost to handleSend's isProcessing early-return.
 *
 * Reuses: Voice (STT/TTS state), toggleMicMode/restartListening,
 * speak/stopSpeaking, autoRead, live-mode orb DOM, connectors
 * deliveryState/decideInterruption. No-mic / no-STT browsers get a
 * text-only call with spoken replies instead of an error.
 *
 * Node: module.exports exposes the pure queue + state machine.
 */
(function (global) {
  'use strict';

  /* ---------------- pure core (testable) ---------------- */

  function createQueue(opts) {
    opts = opts || {};
    var dispatch = opts.dispatch || function () {};
    var isBusy = opts.isBusy || function () { return false; };
    var canBarge = opts.canBarge || function () { return false; };
    var decide = opts.decide || function () { return { action: 'fold' }; };
    var items = [];
    var seq = 0;
    var log = [];

    function enqueue(source, text, meta) {
      var item = {
        seq: ++seq,
        source: source || 'typed', // voice | typed | attachment | live
        text: String(text == null ? '' : text),
        attachments: !!(meta && meta.attachments),
        ts: Date.now(),
        state: 'queued'
      };
      items.push(item);
      log.push(item);
      tick();
      return item;
    }

    function tick() {
      // Dispatch in order. Head-of-line: if busy, only an
      // immediate-intent head may barge (and only when a barge-in
      // path exists); everything else waits its turn.
      while (items.length) {
        var head = items[0];
        if (isBusy()) {
          var decision = head.attachments
            ? { action: 'fold' }
            : decide(head.text);
          if (decision.action === 'fold' || !canBarge()) return false;
          head.state = 'barged';
        } else {
          head.state = 'dispatched';
        }
        items.shift();
        dispatch(head);
        // One dispatch per tick when it made us busy; loop only
        // while still idle (e.g. no-op sends).
        if (isBusy()) return true;
      }
      return true;
    }

    return {
      enqueue: enqueue,
      tick: tick,
      pending: function () { return items.slice(); },
      log: function () { return log.slice(); },
      clear: function () { items.length = 0; }
    };
  }

  function createCallState() {
    return {
      active: false,
      muted: false,
      expanded: false,
      status: 'idle', // idle|listening|thinking|speaking|muted|no-mic
      startedAt: 0,
      micAvailable: true,
      micState: 'unknown', // ok|denied|busy|no-device|unsupported|network
      micError: null,      // {kind,label,hint} from AutumnVad
      priorAutoRead: null
    };
  }

  /* Status precedence: speaking > thinking > muted/no-mic >
   * listening. Pure so the bar/orb indicators are testable. */
  function deriveStatus(s, env) {
    if (!s.active) return 'idle';
    env = env || {};
    if (env.speaking) return 'speaking';
    if (env.thinking) return 'thinking';
    if (!s.micAvailable) return 'no-mic';
    if (s.muted) return 'muted';
    return 'listening';
  }

  var api = {
    createQueue: createQueue,
    createCallState: createCallState,
    deriveStatus: deriveStatus
  };
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  if (!global || typeof document === 'undefined') return;
  if (global.AUTUMN_CALL === false) return;

  /* ---------------- browser layer ---------------- */

  var state = createCallState();
  var bar = null, statusEl = null, timerEl = null, queueEl = null, transcriptEl = null;
  var muteBtn = null, expandBtn = null, retryBtn = null, hintEl = null;
  var pollTimer = null, dispatching = false, lastTypedAt = 0;
  var origOpenLive = null, origCloseLive = null, origHandleLive = null;
  var origHandleSend = null;

  function $(id) { return document.getElementById(id); }
  function voice() { return global.Voice || null; }
  function connectors() { return global.AutumnConnectors || null; }

  function deliveryPhase() {
    var c = connectors();
    try {
      if (c && c.deliveryState) return c.deliveryState().phase || 'idle';
    } catch (e) { /* ignore */ }
    return 'idle';
  }
  function isSpeaking() {
    var v = voice();
    if (v && v.speaking) return true;
    if (deliveryPhase() === 'speaking') return true;
    try {
      if (global.speechSynthesis && global.speechSynthesis.speaking) {
        return true;
      }
    } catch (e) { /* ignore */ }
    return false;
  }
  function isThinking() {
    if (deliveryPhase() === 'thinking') return true;
    try { if (global.S && global.S.isProcessing) return true; }
    catch (e) { /* ignore */ }
    return false;
  }
  function isBusy() { return isSpeaking() || isThinking(); }
  /* Barge-in only exists on the connectors delivery path; during
   * plain isProcessing a dispatched send would early-return and
   * be lost, so those prompts hold in the queue instead. */
  function canBarge() { return deliveryPhase() !== 'idle'; }

  var queue = createQueue({
    isBusy: isBusy,
    canBarge: canBarge,
    decide: function (text) {
      var c = connectors();
      if (c && c.decideInterruption) {
        try { return c.decideInterruption(text, c.deliveryState()); }
        catch (e) { /* fall through */ }
      }
      return { action: 'fold' };
    },
    dispatch: function (item) {
      // Override send: queued voice/typed/attachment prompts post
      // directly; the text-only composer (and any draft being typed
      // right now) is never populated or clobbered by dispatch.
      dispatching = true;
      try {
        if (typeof global.handleSend === 'function') {
          global.handleSend(item.text || '');
        }
      } finally {
        dispatching = false;
      }
      refreshBar();
    }
  });

  function hasAttachments() {
    var c = connectors();
    if (c && c.hasPendingAttachments) {
      try { return !!c.hasPendingAttachments(); } catch (e) { /* */ }
    }
    try {
      return !!(global.S && global.S.pendingImages &&
        global.S.pendingImages.length);
    } catch (e) { return false; }
  }

  function enqueueFromComposer(source) {
    var input = $('chat-input');
    var text = input && input.value ? input.value.trim() : '';
    var attach = hasAttachments();
    if (!text && !attach) return null;
    if (input) input.value = '';
    var item = queue.enqueue(
      attach && !text ? 'attachment' : (source || 'typed'),
      text, { attachments: attach });
    refreshBar();
    return item;
  }

  /* Intercept sends during a call so every source joins the queue.
   * Wraps whatever handleSend is current (connectors wrap included);
   * our own dispatch passes straight through. Outside a call the
   * wrapper is transparent. */
  function installSendWrap() {
    if (typeof global.handleSend !== 'function') return false;
    if (global.handleSend.__autCallWrap) return true;
    var inner = global.handleSend;
    origHandleSend = inner;
    var wrapped = function () {
      if (!state.active || dispatching) {
        return inner.apply(this, arguments);
      }
      var input = $('chat-input');
      var text = input && input.value ? input.value.trim() : '';
      if (!text && !hasAttachments()) {
        return inner.apply(this, arguments);
      }
      // Voice transcript vs typed: STT fills the box without
      // keystrokes; recent typing means the user typed it.
      var v = voice();
      var source = (v && v.active && Date.now() - lastTypedAt > 1500)
        ? 'voice' : 'typed';
      enqueueFromComposer(source);
      return undefined;
    };
    wrapped.__autCallWrap = true;
    wrapped.__original = inner;
    try { global.handleSend = wrapped; } catch (e) { return false; }
    return global.handleSend === wrapped;
  }

  function sttAvailable() {
    return !!(global.SpeechRecognition ||
      global.webkitSpeechRecognition);
  }

  function setMicState(kind, info) {
    state.micState = kind || 'unknown';
    state.micError = info || null;
    state.micAvailable = !(kind && kind !== 'ok' &&
      kind !== 'unknown' && kind !== 'transient');
    refreshBar();
    return state;
  }

  /* Retry mic without touching the call: typing, queue, and
   * spoken replies keep going; only capture is re-attempted
   * (recognition-first, sharing-friendly, via AutumnVad). */
  function retryMic() {
    if (!state.active) return state;
    state.muted = false;
    setMicState('unknown', null);
    var v = voice();
    if (v) v.active = true;
    try {
      if (global.AutumnVad && global.AutumnVad.retryMic) {
        global.AutumnVad.retryMic();
        refreshBar();
        return state;
      }
    } catch (e) { /* fall through to plain start */ }
    startListening();
    refreshBar();
    return state;
  }

  function startListening() {
    var v = voice();
    if (!v || !sttAvailable()) {
      setMicState('unsupported', {
        kind: 'unsupported',
        label: 'Speech recognition unsupported',
        hint: 'Use Chrome/Edge/Safari for voice, or type to talk.'
      });
      return false;
    }
    state.micAvailable = true;
    if (typeof global.initSTT === 'function' && !v.recognition) {
      try { global.initSTT(); } catch (e) { /* ignore */ }
    }
    if (!v.recognition) {
      setMicState('unsupported', {
        kind: 'unsupported',
        label: 'Speech recognition unsupported',
        hint: 'Use Chrome/Edge/Safari for voice, or type to talk.'
      });
      return false;
    }
    v.active = true;
    var mb = $('mic-btn');
    if (mb) mb.classList.add('recording');
    var vi = $('voice-indicator');
    if (vi) vi.classList.add('show');
    if (typeof global.restartListeningIfActive === 'function') {
      global.restartListeningIfActive();
    }
    return true;
  }

  /* Autoplay unlock, inside the call-start user gesture: resume
   * AudioContext and prime speechSynthesis with a silent
   * utterance so the first spoken reply is not swallowed by
   * browser autoplay policy. Voices load async — kick that too. */
  function unlockSpeech() {
    try {
      var AC = global.AudioContext || global.webkitAudioContext;
      if (AC) {
        var ctx = global._autumnAudioCtx || new AC();
        global._autumnAudioCtx = ctx;
        if (ctx.state === 'suspended') ctx.resume();
      }
    } catch (e) { /* ignore */ }
    try {
      if (global.speechSynthesis) {
        global.speechSynthesis.getVoices();
        var u = new global.SpeechSynthesisUtterance(' ');
        u.volume = 0;
        global.speechSynthesis.speak(u);
        global.speechSynthesis.cancel();
      }
    } catch (e) { /* ignore */ }
  }

  function stopListening() {
    var v = voice();
    if (!v) return;
    v.active = false;
    v.isListening = false;
    try {
      if (global.AutumnVad && global.AutumnVad.stopListening) {
        global.AutumnVad.stopListening();
      }
    } catch (e) { /* ignore */ }
    try { if (v.recognition) v.recognition.stop(); } catch (e) { /* */ }
    var mb = $('mic-btn');
    if (mb) mb.classList.remove('recording');
    var vi = $('voice-indicator');
    if (vi) vi.classList.remove('show');
  }

  function setAutoRead(on) {
    var v = voice();
    if (v) { v.autoRead = !!on; v.enabled = !!on; }
    var sb = $('speaker-btn');
    if (sb) sb.classList.toggle('active', !!on);
  }

  function startCall(opts) {
    opts = opts || {};
    if (state.active) {
      if (opts.expanded) setExpanded(true);
      return state;
    }
    var v = voice();
    state.priorAutoRead = v ? !!v.autoRead : null;
    state.active = true;
    state.muted = false;
    state.startedAt = Date.now();
    document.body.classList.add('aut-call-active');
    unlockSpeech();    // user gesture: TTS must talk back
    setAutoRead(true); // spoken replies for the whole call
    startListening();  // sets micAvailable=false on no-STT
    mountBar();
    setExpanded(!!opts.expanded);
    startPolling();
    refreshBar();
    return state;
  }

  function hangUp() {
    if (!state.active) return state;
    state.active = false;
    state.expanded = false;
    state.status = 'idle';
    queue.clear();
    stopListening();
    var c = connectors();
    try { if (c && c.stopSpeaking) c.stopSpeaking(); } catch (e) { /* */ }
    try {
      if (typeof global.stopSpeaking === 'function') global.stopSpeaking();
    } catch (e) { /* ignore */ }
    var v = voice();
    if (v) v.liveMode = false;
    var live = $('live-mode');
    if (live) live.classList.remove('open');
    document.body.classList.remove('aut-call-active');
    document.body.classList.remove('aut-call-expanded');
    if (state.priorAutoRead !== null) setAutoRead(state.priorAutoRead);
    if (bar) bar.hidden = true;
    stopPolling();
    return state;
  }

  function setMuted(muted) {
    if (!state.active) return state;
    state.muted = !!muted;
    if (state.muted) stopListening();
    else retryMic(); // unmute = fresh sharing-friendly attempt
    refreshBar();
    return state;
  }

  function setExpanded(expanded) {
    state.expanded = !!expanded;
    document.body.classList.toggle('aut-call-expanded', state.expanded);
    var live = $('live-mode');
    var v = voice();
    if (live) live.classList.toggle('open', state.expanded);
    if (v) v.liveMode = state.expanded;
    if (expandBtn) {
      expandBtn.textContent = state.expanded ? '⤡' : '⤢';
      expandBtn.title = state.expanded
        ? 'Collapse to call bar' : 'Expand live view';
      expandBtn.setAttribute('aria-expanded',
        state.expanded ? 'true' : 'false');
    }
    refreshBar();
    return state;
  }

  /* Live-orb integration: LIVE opens a call (expanded); orb Exit /
   * ✕ collapses instead of ending anything; orb transcripts join
   * the unified queue instead of the old separate reply path. */
  function installLiveWrap() {
    if (typeof global.openLiveMode === 'function' &&
        !global.openLiveMode.__autCallWrap) {
      origOpenLive = global.openLiveMode;
      var open = function () { startCall({ expanded: true }); };
      open.__autCallWrap = true;
      global.openLiveMode = open;
    }
    if (typeof global.closeLiveMode === 'function' &&
        !global.closeLiveMode.__autCallWrap) {
      origCloseLive = global.closeLiveMode;
      var close = function () {
        if (state.active) setExpanded(false);
        else if (origCloseLive) origCloseLive();
      };
      close.__autCallWrap = true;
      global.closeLiveMode = close;
    }
    if (typeof global.handleLiveInput === 'function' &&
        !global.handleLiveInput.__autCallWrap) {
      origHandleLive = global.handleLiveInput;
      var handle = function (text) {
        if (!state.active) return origHandleLive(text);
        var t = String(text || '').trim();
        var transcript = $('live-transcript');
        if (transcript) transcript.textContent = t;
        if (t) {
          queue.enqueue('live', t, {});
          refreshBar();
        }
        return undefined;
      };
      handle.__autCallWrap = true;
      global.handleLiveInput = handle;
    }
    if (typeof global.liveTalk === 'function' &&
        !global.liveTalk.__autCallWrap) {
      var origTalk = global.liveTalk;
      var talk = function () {
        if (!state.active) return origTalk();
        if (state.muted) setMuted(false);
        else startListening();
        refreshBar();
        return undefined;
      };
      talk.__autCallWrap = true;
      global.liveTalk = talk;
    }
  }

  function mountBar() {
    if (bar) { bar.hidden = false; return bar; }
    if (!document.body) return null;
    bar = document.createElement('div');
    bar.id = 'aut-call-bar';
    bar.setAttribute('role', 'region');
    bar.setAttribute('aria-label', 'Autumn call controls');

    var dot = document.createElement('span');
    dot.className = 'aut-call-dot';
    statusEl = document.createElement('span');
    statusEl.className = 'aut-call-status';
    timerEl = document.createElement('span');
    timerEl.className = 'aut-call-timer';
    queueEl = document.createElement('span');
    queueEl.className = 'aut-call-queue';
    transcriptEl = document.createElement('span');
    transcriptEl.className = 'aut-call-transcript';

    muteBtn = document.createElement('button');
    muteBtn.type = 'button';
    muteBtn.className = 'aut-call-btn aut-call-mute';
    muteBtn.addEventListener('click', function () {
      setMuted(!state.muted);
    });

    expandBtn = document.createElement('button');
    expandBtn.type = 'button';
    expandBtn.className = 'aut-call-btn aut-call-expand';
    expandBtn.textContent = '⤢';
    expandBtn.title = 'Expand live view';
    expandBtn.addEventListener('click', function () {
      setExpanded(!state.expanded);
    });

    retryBtn = document.createElement('button');
    retryBtn.type = 'button';
    retryBtn.className = 'aut-call-btn aut-call-retry';
    retryBtn.textContent = '↻ Retry mic';
    retryBtn.title = 'Try the microphone again — call stays up';
    retryBtn.setAttribute('aria-label', 'Retry microphone');
    retryBtn.hidden = true;
    retryBtn.addEventListener('click', retryMic);

    hintEl = document.createElement('div');
    hintEl.className = 'aut-call-hint';
    hintEl.hidden = true;

    var hangBtn = document.createElement('button');
    hangBtn.type = 'button';
    hangBtn.className = 'aut-call-btn aut-call-hangup';
    hangBtn.textContent = '✕';
    hangBtn.title = 'Hang up';
    hangBtn.setAttribute('aria-label', 'Hang up');
    hangBtn.addEventListener('click', hangUp);

    bar.appendChild(dot);
    bar.appendChild(statusEl);
    bar.appendChild(timerEl);
    bar.appendChild(queueEl);
    bar.appendChild(transcriptEl);
    bar.appendChild(muteBtn);
    bar.appendChild(retryBtn);
    bar.appendChild(expandBtn);
    bar.appendChild(hangBtn);
    bar.appendChild(hintEl);
    document.body.appendChild(bar);
    return bar;
  }

  /* Composer call button, next to the mic: one tap starts a call,
   * tap again hangs up. Inserted once; minimal-UI grouping and
   * profile/connectors panels are untouched. */
  function mountCallButton() {
    if ($('aut-call-btn')) return true;
    var mic = $('mic-btn');
    if (!mic || !mic.parentNode) return false;
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.id = 'aut-call-btn';
    btn.className = 'mic-btn aut-call-start';
    btn.textContent = '☎';
    btn.title = 'Start voice call — type, attach, and talk at once';
    btn.setAttribute('aria-label', 'Start voice call');
    btn.addEventListener('click', function () {
      if (state.active) hangUp();
      else startCall({});
    });
    mic.parentNode.insertBefore(btn, mic);
    return true;
  }

  var STATUS_LABEL = {
    idle: 'No call',
    listening: 'Listening…',
    thinking: 'Thinking…',
    speaking: 'Speaking…',
    muted: 'Muted',
    'no-mic': 'No mic — type to talk'
  };

  function refreshBar() {
    /* Sync mic truth from AutumnVad (covers load-order and
     * auto-retry recovery); never let a stale no-mic stick. */
    try {
      var vs = global.AutumnVad && global.AutumnVad.session;
      if (vs && state.active && !state.muted &&
          vs.micState && vs.micState !== state.micState) {
        state.micState = vs.micState;
        state.micError = vs.micError || null;
        state.micAvailable = !(vs.micState !== 'ok' &&
          vs.micState !== 'unknown' && vs.micState !== 'transient');
      }
    } catch (e) { /* poll is best-effort */ }
    state.status = deriveStatus(state, {
      speaking: isSpeaking(), thinking: isThinking()
    });
    if (bar) {
      bar.hidden = !state.active;
      bar.dataset.status = state.status;
      bar.dataset.mic = state.micState || 'unknown';
    }
    if (statusEl) {
      statusEl.textContent = state.status === 'no-mic' &&
          state.micError && state.micError.label
        ? state.micError.label + ' — type to talk'
        : (STATUS_LABEL[state.status] || state.status);
    }
    var showRetry = state.active && state.status === 'no-mic' &&
      state.micState !== 'unsupported';
    if (retryBtn) retryBtn.hidden = !showRetry;
    if (hintEl) {
      hintEl.hidden = !(state.active && state.status === 'no-mic' &&
        state.micError && state.micError.hint);
      if (!hintEl.hidden) hintEl.textContent = state.micError.hint;
    }
    if (timerEl && state.active) {
      var secs = Math.floor((Date.now() - state.startedAt) / 1000);
      var mm = String(Math.floor(secs / 60)).padStart(2, '0');
      var ss = String(secs % 60).padStart(2, '0');
      timerEl.textContent = mm + ':' + ss;
    }
    if (queueEl) {
      var n = queue.pending().length;
      queueEl.textContent = n ? (n + ' queued') : '';
    }
    if (transcriptEl) {
      var live = $('live-transcript');
      var interim = live && live.textContent ? live.textContent : '';
      transcriptEl.textContent = interim;
      transcriptEl.hidden = !interim;
    }
    if (muteBtn) {
      muteBtn.textContent = state.muted ? '🔇' : '🎙';
      muteBtn.title = state.muted ? 'Unmute mic' : 'Mute mic';
      muteBtn.setAttribute('aria-pressed',
        state.muted ? 'true' : 'false');
      muteBtn.classList.toggle('is-muted', state.muted);
    }
    var callBtn = $('aut-call-btn');
    if (callBtn) {
      callBtn.classList.toggle('in-call', state.active);
      callBtn.title = state.active
        ? 'Hang up' : 'Start voice call — type, attach, and talk at once';
    }
    if (state.expanded) syncOrb();
  }

  function syncOrb() {
    var orb = $('live-orb');
    var status = $('live-status');
    if (orb) {
      orb.classList.toggle('listening', state.status === 'listening');
      orb.classList.toggle('speaking', state.status === 'speaking');
    }
    if (status) {
      status.textContent = (STATUS_LABEL[state.status] || '')
        .toUpperCase();
    }
    try {
      var list = typeof global.msgs === 'function' ? global.msgs() : [];
      var last = list[list.length - 1];
      var resp = $('live-response');
      if (resp && last && last.role !== 'user') {
        resp.textContent = String(last.text || '').substring(0, 500);
      }
    } catch (e) { /* orb sync is best-effort */ }
  }

  function startPolling() {
    if (pollTimer) return;
    pollTimer = setInterval(function () {
      if (!state.active) return;
      queue.tick(); // drain held prompts once idle, in order
      refreshBar();
    }, 350);
    if (pollTimer && pollTimer.unref) pollTimer.unref();
  }
  function stopPolling() {
    if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
  }

  function mount() {
    installLiveWrap();
    installSendWrap();
    mountCallButton();
    var input = $('chat-input');
    if (input && !input.__autCallTyped) {
      input.__autCallTyped = true;
      input.addEventListener('keydown', function () {
        lastTypedAt = Date.now();
      }, true);
    }
    /* Document-capture Enter/send intercept during a call: runs
     * before the connectors Ergo intercept so typed prompts join
     * the unified queue (dispatch re-enters via handleSend, which
     * connectors still wraps for operate()/barge-in). */
    if (!document.__autCallIntercept) {
      document.__autCallIntercept = true;
      document.addEventListener('keydown', function (ev) {
        if (!state.active || dispatching) return;
        var inp = $('chat-input');
        if (!inp || ev.target !== inp) return;
        if (ev.key !== 'Enter' || ev.shiftKey) return;
        if (!inp.value.trim() && !hasAttachments()) return;
        ev.preventDefault();
        ev.stopPropagation();
        if (ev.stopImmediatePropagation) ev.stopImmediatePropagation();
        enqueueFromComposer('typed');
      }, true);
      document.addEventListener('click', function (ev) {
        if (!state.active || dispatching) return;
        var btn = $('send-btn');
        if (!btn || (ev.target !== btn &&
            !(btn.contains && btn.contains(ev.target)))) return;
        var inp = $('chat-input');
        if (!inp || (!inp.value.trim() && !hasAttachments())) return;
        ev.preventDefault();
        ev.stopPropagation();
        if (ev.stopImmediatePropagation) ev.stopImmediatePropagation();
        enqueueFromComposer('typed');
      }, true);
    }
    return !!$('aut-call-btn');
  }

  api.startCall = startCall;
  api.hangUp = hangUp;
  api.retryMic = retryMic;
  api.setMicState = setMicState;
  api.setMuted = setMuted;
  api.setExpanded = setExpanded;
  api.enqueue = function (source, text, meta) {
    var item = queue.enqueue(source, text, meta);
    refreshBar();
    return item;
  };
  api.state = function () { return state; };
  api.queue = queue;
  api.mount = mount;
  global.AutumnCall = api;

  var tries = 0;
  (function poll() {
    if (mount() || tries++ >= 40) return;
    setTimeout(poll, 250);
  })();
})(typeof window !== 'undefined' ? window :
  (typeof globalThis !== 'undefined' ? globalThis : null));
