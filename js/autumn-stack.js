/* Autumn plus stack — the five circular composer actions (mic,
 * call, connectors/puzzle, attach, fx) collapse into one + button
 * beside the typing field. Tap + expands a vertical stack of
 * circle buttons, spaced with slight overlap, NO background panel
 * behind them. Picking one runs it and collapses the stack;
 * tapping anywhere else collapses it. Web parity with iOS. */
(function (global) {
  'use strict';
  if (!global || typeof document === 'undefined') return;
  if (global.AUTUMN_STACK === false) return;

  function $(id) { return document.getElementById(id); }

  var ACTIONS = [
    { id: 'fx', icon: 'ƒx', label: 'LaTeX / Math Solver', run: function () {
        var b = document.querySelector('.aut-math-fx-btn');
        if (b) { b.click(); return; }
        if (global.AutumnLatex && global.AutumnLatex.openCanvas) {
          global.AutumnLatex.openCanvas('');
        }
      } },
    { id: 'attach', icon: '📎', label: 'Attach', run: function () {
        if (typeof global.triggerImageUpload === 'function') {
          global.triggerImageUpload();
        }
      } },
    { id: 'connectors', icon: '🧩', label: 'Connectors', run: function () {
        var b = $('autumn-connectors-btn');
        if (b) b.click();
      } },
    { id: 'call', icon: '☎', label: 'Voice call', run: function () {
        var b = $('aut-call-btn');
        if (b) { b.click(); return; }
        if (global.AutumnCall) {
          if (global.AutumnCall.state().active) global.AutumnCall.hangUp();
          else global.AutumnCall.startCall({});
        }
      } },
    { id: 'mic', icon: '🎙', label: 'Voice input', run: function () {
        if (typeof global.toggleMicMode === 'function') {
          global.toggleMicMode();
        }
      } }
  ];

  var wrap = null, plusBtn = null, stackEl = null, expanded = false;

  function setExpanded(on) {
    expanded = !!on;
    if (stackEl) stackEl.hidden = !expanded;
    if (plusBtn) {
      plusBtn.setAttribute('aria-expanded', expanded ? 'true' : 'false');
      plusBtn.classList.toggle('is-open', expanded);
    }
    if (wrap) wrap.classList.toggle('is-open', expanded);
  }

  function injectCss() {
    if ($('aut-stack-css')) return;
    var st = document.createElement('style');
    st.id = 'aut-stack-css';
    st.textContent =
      '#aut-stack-wrap{position:relative;flex-shrink:0;display:flex;align-items:center;overflow:visible}' +
      /* Prompt area: fixed height, dynamic width, tighter margins.
       * The stack is absolutely positioned on its own overlay layer
       * anchored to the + button, so opening it never spreads or
       * resizes the prompt background/layout. */
      '#input-area{position:relative;overflow:visible}' +
      '#input-bar{height:54px;box-sizing:border-box;padding:6px 8px;gap:6px}' +
      '#input-pill{min-height:40px}' +
      '#input-tray{display:none!important}' +
      '#aut-stack-plus{width:40px;height:40px;border-radius:50%;cursor:pointer;' +
      'font-size:22px;line-height:1;display:flex;align-items:center;justify-content:center;' +
      'background:rgba(255,255,255,.06);border:1px solid var(--border,#444);' +
      'color:var(--cyan,#00e5ff);transition:transform .25s}' +
      '#aut-stack-plus.is-open{transform:rotate(45deg)}' +
      /* No background panel: transparent container, circles only. */
      '#aut-stack{position:absolute;bottom:calc(100% + 4px);left:50%;' +
      'transform:translateX(-50%);display:flex;flex-direction:column;' +
      'align-items:center;background:transparent;border:none;box-shadow:none;' +
      'padding:0;margin:0;z-index:9999;pointer-events:auto}' +
      '#aut-stack[hidden]{display:none}' +
      '.aut-stack-btn{width:44px;height:44px;border-radius:50%;cursor:pointer;' +
      'font-size:17px;display:flex;align-items:center;justify-content:center;' +
      'background:rgba(20,20,28,.92);border:1px solid var(--border,#444);' +
      'color:var(--cyan,#00e5ff);box-shadow:0 4px 14px rgba(0,0,0,.35);' +
      'margin-top:-7px}' + /* slight overlap */
      '.aut-stack-btn:first-child{margin-top:0}' +
      /* Collapsed originals: mic/call in pill, tray +, fixed
       * connectors + floating fx live inside the stack now. */
      'body.aut-stack-on #mic-btn,body.aut-stack-on #aut-call-btn,' +
      'body.aut-stack-on #plus-btn,body.aut-stack-on #autumn-connectors-btn,' +
      'body.aut-stack-on .aut-math-fx-floating{display:none!important}';
    document.head.appendChild(st);
  }

  function mount() {
    if ($('aut-stack-wrap')) return true;
    var bar = $('input-bar');
    var pill = $('input-pill');
    if (!bar || !pill) return false;
    injectCss();
    wrap = document.createElement('div');
    wrap.id = 'aut-stack-wrap';
    stackEl = document.createElement('div');
    stackEl.id = 'aut-stack';
    stackEl.hidden = true;
    stackEl.setAttribute('role', 'menu');
    ACTIONS.forEach(function (a) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'aut-stack-btn';
      b.dataset.action = a.id;
      b.textContent = a.icon;
      b.title = a.label;
      b.setAttribute('aria-label', a.label);
      b.addEventListener('click', function (ev) {
        ev.stopPropagation();
        setExpanded(false); // pick -> collapse, then run
        a.run();
      });
      stackEl.appendChild(b);
    });
    plusBtn = document.createElement('button');
    plusBtn.type = 'button';
    plusBtn.id = 'aut-stack-plus';
    plusBtn.textContent = '+';
    plusBtn.title = 'More actions';
    plusBtn.setAttribute('aria-label', 'More actions');
    plusBtn.setAttribute('aria-expanded', 'false');
    plusBtn.addEventListener('click', function (ev) {
      ev.stopPropagation();
      setExpanded(!expanded);
    });
    wrap.appendChild(stackEl);
    wrap.appendChild(plusBtn);
    bar.insertBefore(wrap, pill);
    document.body.classList.add('aut-stack-on');
    /* Tap elsewhere collapses. */
    document.addEventListener('click', function (ev) {
      if (!expanded) return;
      if (wrap && wrap.contains(ev.target)) return;
      setExpanded(false);
    }, true);
    document.addEventListener('keydown', function (ev) {
      if (expanded && ev.key === 'Escape') setExpanded(false);
    }, true);
    return true;
  }

  global.AutumnStack = {
    mount: mount,
    setExpanded: setExpanded,
    isExpanded: function () { return expanded; },
    actions: ACTIONS.map(function (a) { return a.id; })
  };

  var tries = 0;
  (function poll() {
    if (mount() || tries++ >= 40) return;
    setTimeout(poll, 250);
  })();
})(typeof window !== 'undefined' ? window :
  (typeof globalThis !== 'undefined' ? globalThis : null));
