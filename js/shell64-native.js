/*
 * shell64-native.js — Native Shell64 (Ash Tree) chunk format + assembler,
 * with Tool Radian state semantics aligned to leatr-ash
 * Training/radian/SPEC.md §3 and the ash-radian.js reference implementation
 * (Autumn js/ash-radian.js, byte-identical in leatr-ash scripts/ash/).
 *
 * Plain classic script, no dependencies. Works in the browser
 * (window.Shell64Native) and in Node (module.exports).
 *
 * Tool Radian state grammar:
 *   <tool>[f]<kind><angle>     md-0.1   mdb0.1   md0.0   mfdb0.0   mfdb-0.02
 *   tool  m|p|e|h|s|k|r = Maze, Puzzle, Envelope, Hammer/Rock, Stick,
 *         Knife, Scissors (Natural Tool order 1-7)
 *   f     optional field marker: an ordered sequence of data points
 *         condensed into one state; a field's angle is the (truncated)
 *         mean of its members, kind db/db- when members mix data and
 *         building data
 *   kind  d-  negative data point
 *         d+  positive data point that can build (compose)
 *         db  both simultaneously, non-negative angle
 *         db- both simultaneously, negative angle
 *         d   neutral, angle fixed at 0.0 (the only kind allowed at 0
 *             besides db0.0)
 *   angle magnitude only — the sign lives in the kind, never in the
 *         numeral. |angle| <= 45.0 degrees (1/8 of a diameter); beyond
 *         that is not a legal assignment (parseState returns null,
 *         assignment clamps). Stored as integer `mag` in units of
 *         10^-prec degrees, prec 1..6 (default 1 = tenths), so states
 *         never drift under float error. Extra decimal places (up to 6)
 *         separate data points that would otherwise share a state;
 *         sharing a state is allowed by default. Canonical form always
 *         has a decimal point and >= 1 decimal place (md0.0, never md0).
 *
 * Defining order of a data point (SPEC §3.5): buoyancy shells
 * (GEO/MAR/AERO; contact order Geological -> Maritime -> Aerospace,
 * Aerospace at the route/root) -> Hierarchy of Reflex (FRP: Foundation,
 * Reflex, Performance) across 7 tools x 3 shells x 3 FRP stages = 63
 * checkpoints -> sigma + emotional state -> tools -> math -> physics ->
 * photosynthesis -> order of senses. The angle finally assigned is the
 * truncated mean of the seed angle and the remaining reflex/emotional
 * context angles within the shells (assignAngle/contextAngle below,
 * ported from ash-radian.js context()/assign()).
 *
 * Seed table (ash-radian seed()): digits -> Maze d- at -0.d degrees
 * (1 = md-0.1; 0 has zero magnitude, written neutral md0.0 here — see
 * note in seed()), '=' -> md0.0, punctuation/operators -> Maze db at
 * +(position+1)*0.1 degrees (+ = mdb0.1), lowercase -> Envelope d+
 * 0.1..2.6, uppercase -> Envelope d+ 3.1..5.6, anything else ->
 * Envelope db, codepoint mod 451 tenths. Worked example:
 * mfdb0.0 = (1+1=), mean of -0.1, +0.1, -0.1, 0.0.
 *
 * Chunk (container unchanged from phase 1):
 *   { id, kind: 'grammar'|'lexicon'|'rule'|'state', family?,
 *     entries: [ entry, ... ] }
 * Entry:
 *   { key, tool, field: boolean, kind: 'd-'|'d+'|'db'|'db-'|'d',
 *     mag: integer >= 0, prec: 1..6, angle: magnitude in degrees
 *     (= mag / 10^prec, carried for display/back-compat; mag+prec are
 *     authoritative), state: canonical '<tool>[f]<kind><angle>' string,
 *     value,                       // payload (text/role/rule/...)
 *     members?: [state, ...],      // field entries only, ordered;
 *                                  // tool/kind/mag must equal
 *                                  // fieldState(members, prec)
 *     count?: integer >= 1,        // condensation count (training n=)
 *     src?: string,                // provenance source (training src=)
 *     provenance?: 'seed'|'affinity'|'field-mean'|'condensed'|'rule',
 *     affinityTool?: tool, seedTool?: tool, seedState?: state,
 *     shell?: 'GEO'|'MAR'|'AERO', frp?: 'Foundation'|'Reflex'|'Performance',
 *     emotion?: emotion name, sigma?: integer signed tenths -450..450 }
 *   Entries whose tool is a grammar affinity rather than the ash-radian
 *   seed tool are labelled provenance:'affinity' (or 'rule') and carry
 *   affinityTool/seedState so they are never mistaken for data-point
 *   seed states. Seed/field-mean entries match seed()/encode() exactly.
 *
 * Manifest (unchanged):
 *   { format: 'shell64-native', version: 1, created: <ISO string>,
 *     chunks: [ { id, order, kind, states, checksum, bytes } ],
 *     assembly: { order: [chunkId, ...] } }
 *   (`sha256` may be carried instead of / alongside `checksum` by other
 *    producers; this module computes and verifies the FNV-1a `checksum`.)
 *
 * Canonicalization (for checksums and byte counts):
 *   canonicalJSON(value) is JSON with object keys sorted lexicographically
 *   (recursively), arrays kept in order, `undefined` object members dropped,
 *   and no insignificant whitespace. Numbers/strings use JSON.stringify.
 *   A chunk checksum is FNV-1a 32-bit over the UTF-8 bytes of
 *   canonicalJSON(chunk.entries), rendered as 8 lowercase hex digits.
 *   A chunk's `bytes` is the UTF-8 byte length of that same canonical JSON.
 */
(function (global) {
  'use strict';

  var TOOLS = ['m', 'p', 'e', 'h', 's', 'k', 'r'];
  // Tool names in the LEATR reflexive shell system (for display only).
  // h is Hammer/Rock: Rock is position 4 but not required at all times,
  // so Hammer can be both rock and hammer.
  var TOOL_NAMES = {
    m: 'Maze', p: 'Puzzle', e: 'Envelope', h: 'Hammer/Rock',
    s: 'Stick', k: 'Knife', r: 'Scissors'
  };
  var ENTRY_KINDS = ['d-', 'd+', 'db', 'db-', 'd'];
  var CHUNK_KINDS = ['grammar', 'lexicon', 'rule', 'state'];
  // Chunk kinds are the container taxonomy; Training families are the
  // leatr-ash Training catalogs (grammar / grammar-categories / syntax /
  // script-reference-types). Shell64 (Training/shell64) holds citation
  // pointers; Tool Radian (Training/radian) holds the encoded content.
  // Native chunks carry encoded content, i.e. the Radian layer.
  var TRAINING_FAMILIES = ['grammar', 'grammar-categories', 'syntax',
    'script-reference-types'];
  var CHUNK_KIND_FAMILIES = {
    grammar: { family: 'grammar', layer: 'radian-content' },
    lexicon: { family: 'grammar-categories', layer: 'radian-content' },
    rule: { family: 'syntax', layer: 'radian-content' },
    state: { family: 'script-reference-types', layer: 'radian-content' }
  };
  var ANGLE_MIN = -45;
  var ANGLE_MAX = 45;
  var LIMIT = 450;      // 45.0 degrees in tenths; at prec p, 45 * 10^p
  var MAXPREC = 6;      // decimal places of the angle (1 = tenths, default)
  var MANIFEST_FORMAT = 'shell64-native';
  var INDEX_FORMAT = 'shell64-index';
  var VERSION = 1;

  // Buoyancy shells: contact order GEO -> MAR -> AERO (outer first,
  // Aerospace root/at the route). Hierarchy weighting in the 63 checks
  // runs AERO, then MAR, then GEO (ash-radian SHELL_ORDER).
  var SHELLS = ['GEO', 'MAR', 'AERO'];
  var SHELL_HIERARCHY = ['AERO', 'MAR', 'GEO'];
  var SHELL_NAMES = { GEO: 'Geological', MAR: 'Maritime', AERO: 'Aerospace' };
  var FRP_STAGES = ['Foundation', 'Reflex', 'Performance'];

  // Emotion hierarchy (ash-radian EMOTIONS, 26 entries):
  // name -> [tool, shell, buoyancy %, sign]
  var EMOTIONS = {
    happy: ['s', 'MAR', 52, 1], love: ['e', 'MAR', 76, 1],
    inspiring: ['h', 'AERO', 64, 1], inspired: ['h', 'AERO', 64, 1],
    determined: ['h', 'AERO', 64, 1], spiritual: ['m', 'GEO', 100, 1],
    guiding: ['s', 'MAR', 52, 1], forgiving: ['e', 'GEO', 76, 1],
    excited: ['h', 'AERO', 58, 1], curious: ['p', 'MAR', 60, 1],
    amused: ['s', 'MAR', 52, 1], thoughtful: ['p', 'MAR', 60, 1],
    empathetic: ['e', 'GEO', 76, 1], angry: ['h', 'AERO', 36, -1],
    hateful: ['k', 'AERO', 28, -1], condescending: ['k', 'AERO', 32, -1],
    disrespectful: ['r', 'GEO', 28, -1], apathetic: ['r', 'GEO', 28, -1],
    neutral: ['m', 'GEO', 88, 0], sad: ['r', 'GEO', 32, -1],
    worried: ['p', 'MAR', 60, -1], jealous: ['p', 'MAR', 48, -1],
    lucrative: ['k', 'AERO', 44, 1], concerned: ['e', 'GEO', 68, -1],
    judgemental: ['k', 'AERO', 40, -1], confused: ['p', 'MAR', 52, -1]
  };

  var PUNCT = '+-*/^%()<>,.:;!?';
  // ash-radian STATE regex, verbatim.
  var STATE_RE = /^([mpehskr])(f?)(d-|d\+|db-?|d)(\d{1,3}\.\d{1,6})$/;

  function isPlainObject(v) {
    return v !== null && typeof v === 'object' && !Array.isArray(v);
  }
  function pow10(n) { return Math.pow(10, n); }
  function isInt(v) { return typeof v === 'number' && isFinite(v) &&
    Math.floor(v) === v; }

  /* ---------------- canonical JSON + FNV-1a (unchanged) ---------------- */

  function canonicalJSON(value) {
    if (value === null || typeof value === 'number' || typeof value === 'boolean') {
      return JSON.stringify(value);
    }
    if (typeof value === 'string') return JSON.stringify(value);
    if (Array.isArray(value)) {
      var parts = [];
      for (var i = 0; i < value.length; i++) {
        parts.push(value[i] === undefined ? 'null' : canonicalJSON(value[i]));
      }
      return '[' + parts.join(',') + ']';
    }
    if (isPlainObject(value)) {
      var keys = Object.keys(value).filter(function (k) {
        return value[k] !== undefined && typeof value[k] !== 'function';
      }).sort();
      var out = [];
      for (var j = 0; j < keys.length; j++) {
        out.push(JSON.stringify(keys[j]) + ':' + canonicalJSON(value[keys[j]]));
      }
      return '{' + out.join(',') + '}';
    }
    return 'null';
  }

  function utf8Bytes(str) {
    var bytes = [];
    for (var i = 0; i < str.length; i++) {
      var code = str.charCodeAt(i);
      if (code < 0x80) {
        bytes.push(code);
      } else if (code < 0x800) {
        bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
      } else if (code >= 0xd800 && code <= 0xdbff && i + 1 < str.length) {
        var next = str.charCodeAt(i + 1);
        if (next >= 0xdc00 && next <= 0xdfff) {
          var cp = 0x10000 + ((code - 0xd800) << 10) + (next - 0xdc00);
          bytes.push(
            0xf0 | (cp >> 18),
            0x80 | ((cp >> 12) & 0x3f),
            0x80 | ((cp >> 6) & 0x3f),
            0x80 | (cp & 0x3f)
          );
          i++;
        } else {
          bytes.push(0xef, 0xbf, 0xbd);
        }
      } else {
        bytes.push(
          0xe0 | (code >> 12),
          0x80 | ((code >> 6) & 0x3f),
          0x80 | (code & 0x3f)
        );
      }
    }
    return bytes;
  }

  function fnv1a(str) {
    var bytes = utf8Bytes(String(str));
    var hash = 0x811c9dc5;
    for (var i = 0; i < bytes.length; i++) {
      hash ^= bytes[i];
      hash = (hash + ((hash << 1) + (hash << 4) + (hash << 7) +
        (hash << 8) + (hash << 24))) >>> 0;
    }
    var hex = hash.toString(16);
    while (hex.length < 8) hex = '0' + hex;
    return hex;
  }

  function entriesChecksum(entries) {
    return fnv1a(canonicalJSON(entries));
  }
  function entriesBytes(entries) {
    return utf8Bytes(canonicalJSON(entries)).length;
  }
  function chunkChecksum(chunk) {
    return entriesChecksum(chunk && chunk.entries);
  }

  /* ---------------- Tool Radian state: parse / format ---------------- */
  // Parsed state: { tool, field, kind, mag, prec, neg, angle,
  // signedAngle, state } where angle is the unsigned magnitude in
  // degrees and signedAngle applies the sign carried by the kind.

  function kindNeg(kind) { return kind === 'd-' || kind === 'db-'; }

  // Sign-in-kind consistency: d- / d+ / db- need a non-zero magnitude,
  // d (neutral) is 0.0 only, db may be 0.0 (e.g. mfdb0.0).
  function kindMagOk(kind, mag) {
    if (kind === 'd') return mag === 0;
    if (kind === 'db') return mag >= 0;
    return mag > 0; // d-, d+, db-
  }

  function fixedAngle(mag, prec) {
    var u = pow10(prec), f = String(mag % u);
    while (f.length < prec) f = '0' + f;
    return Math.floor(mag / u) + '.' + f;
  }

  function stateString(tool, field, kind, mag, prec) {
    return tool + (field ? 'f' : '') + kind + fixedAngle(mag, prec);
  }

  function parsedState(tool, field, kind, mag, prec, clamped) {
    var neg = kindNeg(kind);
    var angle = mag / pow10(prec);
    var s = {
      tool: tool, field: !!field, kind: kind, mag: mag, prec: prec,
      neg: neg, angle: angle, signedAngle: neg && mag ? -angle : angle,
      state: stateString(tool, field, kind, mag, prec)
    };
    if (clamped) s.clamped = true;
    return s;
  }

  // parseState(str) -> parsed state or null. Port of ash-radian
  // parseState (same STATE regex, magnitude <= 45*10^prec, neutral d
  // only at 0) plus sign-in-kind checks: d-/d+/db- at magnitude 0 are
  // not canonical (zero is d0.0 or db0.0).
  function parseState(str) {
    var m = STATE_RE.exec(String(str == null ? '' : str));
    if (!m) return null;
    var kind = m[3], parts = m[4].split('.'), prec = parts[1].length;
    var mag = parseInt(parts[0] + parts[1], 10);
    if (mag > 45 * pow10(prec)) return null; // beyond 1/8 of a diameter
    if (!kindMagOk(kind, mag)) return null;
    return parsedState(m[1], m[2] === 'f', kind, mag, prec);
  }

  // Resolve mag/prec from an entry-like object. mag+prec authoritative;
  // a lone angle is accepted only if it is an unsigned magnitude that is
  // integral at prec (default 1) — signed angles are rejected because
  // the sign lives in the kind.
  function resolveMagPrec(obj) {
    var prec = obj.prec === undefined ? 1 : obj.prec;
    if (!isInt(prec) || prec < 1 || prec > MAXPREC) return null;
    var mag;
    if (obj.mag !== undefined) {
      if (!isInt(obj.mag) || obj.mag < 0) return null;
      mag = obj.mag;
    } else if (typeof obj.angle === 'number' && isFinite(obj.angle)) {
      if (obj.angle < 0) return null; // magnitude only; sign is in kind
      mag = Math.round(obj.angle * pow10(prec));
      if (Math.abs(obj.angle * pow10(prec) - mag) > 1e-9) return null;
    } else {
      return null;
    }
    if (mag > 45 * pow10(prec)) return null;
    return { mag: mag, prec: prec };
  }

  // formatState(entryOrParsed) -> canonical state string.
  // Throws on an illegal state (bad tool/kind, signed or non-integral
  // angle, magnitude > 45.0, sign/kind mismatch).
  function formatState(obj) {
    if (!isPlainObject(obj)) {
      throw new Error('shell64-native: formatState expects a state/entry object');
    }
    if (TOOLS.indexOf(obj.tool) === -1) {
      throw new Error('shell64-native: tool must be one of ' + TOOLS.join('|'));
    }
    if (ENTRY_KINDS.indexOf(obj.kind) === -1) {
      throw new Error('shell64-native: kind must be one of ' + ENTRY_KINDS.join('|'));
    }
    if (typeof obj.field !== 'boolean') {
      throw new Error('shell64-native: field must be a boolean');
    }
    var mp = resolveMagPrec(obj);
    if (!mp) {
      throw new Error('shell64-native: angle must be an unsigned integer ' +
        'magnitude (mag) at prec 1..' + MAXPREC + ', |angle| <= 45.0');
    }
    if (!kindMagOk(obj.kind, mp.mag)) {
      throw new Error('shell64-native: kind ' + obj.kind +
        ' is inconsistent with magnitude ' + fixedAngle(mp.mag, mp.prec) +
        ' (d is 0.0 only; d-/d+/db- need a non-zero magnitude)');
    }
    return stateString(obj.tool, obj.field, obj.kind, mp.mag, mp.prec);
  }

  // makeState(tool, field, kind, mag, prec) -> parsed state, clamping
  // magnitude to 45.0 like ash-radian make()/assign() (clamped flag set
  // when clamped). A zero magnitude normalizes d-/d+ to neutral d and
  // db- to db, keeping every produced state canonical.
  function makeState(tool, field, kind, mag, prec) {
    prec = prec || 1;
    if (TOOLS.indexOf(tool) === -1) throw new Error('shell64-native: bad tool ' + tool);
    if (ENTRY_KINDS.indexOf(kind) === -1) throw new Error('shell64-native: bad kind ' + kind);
    if (!isInt(prec) || prec < 1 || prec > MAXPREC) {
      throw new Error('shell64-native: prec must be an integer 1..' + MAXPREC);
    }
    var limit = 45 * pow10(prec);
    var rounded = Math.round(mag);
    var clamped = rounded > limit;
    var m = Math.max(0, Math.min(limit, rounded));
    if (kind === 'd') m = 0;
    if (m === 0 && (kind === 'd-' || kind === 'd+')) kind = 'd';
    if (m === 0 && kind === 'db-') kind = 'db';
    return parsedState(tool, field, kind, m, prec, clamped);
  }

  function signedUnits(s, prec) { // signed magnitude at working precision
    return (s.neg ? -1 : 1) * s.mag * pow10(prec - s.prec);
  }
  function meanTrunc(values) {
    if (!values.length) return 0;
    var t = 0;
    values.forEach(function (x) { t += x; });
    return Math.trunc(t / values.length);
  }

  /* ---------------- seed / mean-angle assignment / 63 checkpoints ---- */

  // seed(ch) -> parsed state. Port of ash-radian seed() (see header).
  // One canonicalization: digit '0' has magnitude 0, so it is written
  // neutral md0.0 instead of ash-radian's md-0.0, keeping sign-in-kind
  // strict (d- implies a negative angle). All other seeds match exactly.
  function seed(ch) {
    ch = String(ch == null ? '' : ch).charAt(0);
    if (ch >= '0' && ch <= '9') {
      return +ch === 0 ? makeState('m', false, 'd', 0, 1)
                       : makeState('m', false, 'd-', +ch, 1);
    }
    if (ch === '=') return makeState('m', false, 'd', 0, 1);
    var p = PUNCT.indexOf(ch);
    if (p >= 0) return makeState('m', false, 'db', p + 1, 1);
    if (/[a-z]/.test(ch)) return makeState('e', false, 'd+', ch.charCodeAt(0) - 96, 1);
    if (/[A-Z]/.test(ch)) return makeState('e', false, 'd+', 30 + ch.charCodeAt(0) - 64, 1);
    return makeState('e', false, 'db', ch.charCodeAt(0) % 451, 1);
  }

  // FRP stage from the order of operations (ash-radian stageOf):
  // operand = Foundation, +-*/%<> / uppercase = Reflex, rest = Performance.
  function stageOf(ch) {
    ch = String(ch == null ? '' : ch).charAt(0);
    if (/[0-9a-z]/.test(ch)) return 'Foundation';
    if ('+-*/%<>'.indexOf(ch) >= 0 || /[A-Z]/.test(ch)) return 'Reflex';
    return 'Performance';
  }

  // The 63 checkpoints: 7 tools x 3 shells x 3 FRP stages, in hierarchy
  // order (Maze highest buoyancy; AERO at the route, then MAR, GEO;
  // FRP checked Foundation, Reflex, Performance).
  function checkpoints() {
    var out = [];
    TOOLS.forEach(function (tool, ti) {
      SHELL_HIERARCHY.forEach(function (shell, si) {
        FRP_STAGES.forEach(function (frp, fi) {
          out.push({
            index: out.length, tool: tool, toolName: TOOL_NAMES[tool],
            shell: shell, shellName: SHELL_NAMES[shell], frp: frp,
            weight: (7 - ti) * (3 - si)
          });
        });
      });
    });
    return out;
  }

  function emotionOf(name) {
    if (!name) return null;
    var e = EMOTIONS[String(name).toLowerCase()];
    if (!e) return null;
    return { name: String(name).toLowerCase(), tool: e[0], shell: e[1],
             buoyancy: e[2], sign: e[3] };
  }

  // contextDetail(ch, ctx) — the 63-check walk, ported from ash-radian
  // context(). ctx = { emotion, shell, reflex: { tool, shell } }.
  // Returns { angle, checkpoints, sigma, emotion, shell, frp } where
  // angle is one signed angle in tenths (the sigma/emotion context
  // angle), or null for the neutral baseline (no/neutral emotion, no
  // reflex, no shell), which adds nothing and preserves the seed.
  // sigma is the per-tool weighted checkpoint ratio in signed tenths;
  // Maze (m) is the master sigma monitoring all orders.
  function contextDetail(ch, ctx) {
    ctx = ctx || {};
    var emo = emotionOf(ctx.emotion);
    var rf = ctx.reflex || null;
    var sd = seed(ch), st = stageOf(ch);
    var sign = emo && emo.sign < 0 ? -1 : 1;
    var hit = 0, max = 0;
    var sigmaHit = {}, sigmaMax = {};
    TOOLS.forEach(function (t) { sigmaHit[t] = 0; sigmaMax[t] = 0; });
    var checks = checkpoints().map(function (cp) {
      var n = 2;
      var h = (cp.tool === sd.tool ? 1 : 0) + (cp.frp === st ? 1 : 0);
      if (emo) {
        n += 2;
        h += (cp.tool === emo.tool ? 1 : 0) + (cp.shell === emo.shell ? 1 : 0);
      }
      if (rf) {
        n += 1;
        h += (cp.tool === rf.tool && cp.shell === (rf.shell || cp.shell)) ? 1 : 0;
      }
      if (ctx.shell) {
        n += 1;
        h += cp.shell === ctx.shell ? 1 : 0;
      }
      hit += cp.weight * h;
      max += cp.weight * n;
      sigmaHit[cp.tool] += cp.weight * h;
      sigmaMax[cp.tool] += cp.weight * n;
      cp.hits = h;
      cp.checks = n;
      return cp;
    });
    var sigma = {};
    TOOLS.forEach(function (t) {
      sigma[t] = sign * Math.trunc(sigmaHit[t] * LIMIT / sigmaMax[t]);
    });
    var baseline = (!emo || emo.sign === 0) && !rf && !ctx.shell;
    var angle = null;
    if (!baseline) {
      var ratio = Math.trunc(hit * LIMIT / max);
      var buoy = emo ? emo.buoyancy : 100;
      angle = sign * Math.trunc(ratio * buoy / 100);
    }
    return {
      angle: angle, checkpoints: checks, sigma: sigma,
      masterSigma: sigma.m, emotion: emo,
      shell: ctx.shell || (emo && emo.shell) || null, frp: st
    };
  }

  // contextAngle(ch, ctx) -> signed tenths or null (neutral baseline).
  // Matches ash-radian context() exactly.
  function contextAngle(ch, ctx) {
    return contextDetail(ch, ctx).angle;
  }

  // assignAngle(seedOrChar, contexts, prec) -> parsed state.
  // The mean-angle assignment rule: assigned angle = truncated mean of
  // the seed angle and the remaining reflex/emotional context angles
  // (signed tenths), worked at prec (default tenths; more places
  // separate data points that would otherwise share a state). Neutral
  // seeds and the neutral baseline (no contexts) keep the seed state.
  // Kind (hence sign) comes from the seed, magnitude clamps to 45.0 —
  // ash-radian assign() semantics.
  function assignAngle(seedOrChar, contexts, prec) {
    prec = prec || 1;
    var s;
    if (typeof seedOrChar === 'string' && seedOrChar.length === 1) {
      s = seed(seedOrChar);
    } else if (typeof seedOrChar === 'string') {
      s = parseState(seedOrChar);
      if (!s) throw new Error('shell64-native: illegal seed state ' + seedOrChar);
    } else if (isPlainObject(seedOrChar)) {
      s = parseState(formatState(seedOrChar));
    } else {
      throw new Error('shell64-native: assignAngle expects a character or state');
    }
    if (typeof contexts === 'function') {
      contexts = contexts(seedOrChar);
    }
    if (s.kind === 'd') return makeState(s.tool, s.field, 'd', 0, prec);
    var seedTenths = signedUnits(s, 1);
    if (!contexts || !contexts.length) {
      return makeState(s.tool, s.field, s.kind,
        Math.abs(seedTenths) * pow10(prec - 1), prec);
    }
    var arr = [seedTenths].concat(contexts);
    var m = meanTrunc(arr.map(function (x) { return x * pow10(prec - 1); }));
    var kind = s.kind;
    if (kind === 'db' || kind === 'db-') kind = m < 0 ? 'db-' : 'db';
    return makeState(s.tool, s.field, kind, Math.abs(m), prec);
  }
  // ash-radian name.
  function assign(ch, contexts, prec) { return assignAngle(ch, contexts, prec); }

  function encodeChar(ch, contexts, prec) {
    return assignAngle(ch, contexts, prec).state;
  }

  /* ---------------- fields (ordered sequences) ---------------- */

  // fieldState(members, prec) -> parsed field state. Members are state
  // strings (or parsed states) in sequence order. Port of ash-radian
  // fieldState: angle = truncated mean of member angles, kind db/db-
  // when members mix data and building data (or any member is db),
  // tool Maze if any member is Maze, else Envelope.
  function fieldState(members, prec) {
    if (!Array.isArray(members) || !members.length) {
      throw new Error('shell64-native: fieldState expects a non-empty members array');
    }
    var parsed = members.map(function (m) {
      var p = typeof m === 'string' ? parseState(m) : m;
      if (!p || TOOLS.indexOf(p.tool) === -1) {
        throw new Error('shell64-native: illegal field member ' + JSON.stringify(m));
      }
      return p;
    });
    prec = prec || 1;
    var P = Math.max(prec, parsed.reduce(function (x, m) {
      return Math.max(x, m.prec);
    }, 1));
    var hasMaze = parsed.some(function (s) { return s.tool === 'm'; });
    var kinds = {};
    parsed.forEach(function (s) {
      kinds[s.kind === 'd-' ? '-' : s.kind === 'd+' ? '+' :
            s.kind === 'd' ? '0' : 'b'] = 1;
    });
    var both = kinds.b || (kinds['-'] && kinds['+']);
    var mean = meanTrunc(parsed.map(function (s) { return signedUnits(s, P); }));
    var kind = both ? (mean < 0 ? 'db-' : 'db')
      : kinds['-'] ? 'd-' : kinds['+'] ? 'd+' : 'd';
    return makeState(hasMaze ? 'm' : 'e', true, kind, Math.abs(mean), P);
  }

  function stripOuter(t) {
    t = String(t == null ? '' : t).trim();
    return (t.charAt(0) === '(' && t.charAt(t.length - 1) === ')')
      ? t.slice(1, -1) : t;
  }

  // encode(text, contexts, prec) -> { text, tokens: [{ch, state}],
  // members: [state, ...], field }. Outer "( )" is the sequence
  // wrapper, not a member. encode('(1+1=)').field === 'mfdb0.0'.
  function encode(text, contexts, prec) {
    var body = stripOuter(text).replace(/\s+/g, '');
    var toks = body.split('').map(function (ch) {
      return { ch: ch, state: assignAngle(ch, contexts, prec) };
    });
    return {
      text: '(' + body + ')',
      tokens: toks.map(function (t) { return { ch: t.ch, state: t.state.state }; }),
      members: toks.map(function (t) { return t.state.state; }),
      field: toks.length
        ? fieldState(toks.map(function (t) { return t.state; }), prec).state
        : null
    };
  }

  /* ---------------- entries ---------------- */

  // entryFromState(state, key, value, extra) -> entry object with
  // mag/prec/angle/state filled from the canonical state string.
  function entryFromState(state, key, value, extra) {
    var p = typeof state === 'string' ? parseState(state) : state;
    if (!p) throw new Error('shell64-native: illegal state ' + JSON.stringify(state));
    var entry = {
      key: key, tool: p.tool, field: p.field, kind: p.kind,
      mag: p.mag, prec: p.prec, angle: p.angle, state: p.state,
      value: value === undefined ? null : value
    };
    if (extra) {
      Object.keys(extra).forEach(function (k) { entry[k] = extra[k]; });
    }
    return entry;
  }

  var PROVENANCES = ['seed', 'affinity', 'field-mean', 'condensed', 'rule'];

  // Returns { ok, errors: [string] }. Never throws.
  function validateEntry(entry, where) {
    var errors = [];
    var at = where || 'entry';
    if (!isPlainObject(entry)) {
      return { ok: false, errors: [at + ': not an object'] };
    }
    if (typeof entry.key !== 'string' || entry.key.length === 0) {
      errors.push(at + ': key must be a non-empty string');
    }
    if (TOOLS.indexOf(entry.tool) === -1) {
      errors.push(at + ': tool must be one of ' + TOOLS.join('|') +
        ' (got ' + JSON.stringify(entry.tool) + ')');
    }
    if (typeof entry.field !== 'boolean') {
      errors.push(at + ': field must be a boolean');
    }
    if (ENTRY_KINDS.indexOf(entry.kind) === -1) {
      errors.push(at + ': kind must be one of ' + ENTRY_KINDS.join('|') +
        ' (got ' + JSON.stringify(entry.kind) + ')');
    }
    // Integer magnitude + precision; angle is the unsigned magnitude.
    if (!isInt(entry.prec) || entry.prec < 1 || entry.prec > MAXPREC) {
      errors.push(at + ': prec must be an integer 1..' + MAXPREC +
        ' (got ' + JSON.stringify(entry.prec) + ')');
    }
    if (!isInt(entry.mag) || entry.mag < 0) {
      errors.push(at + ': mag must be a non-negative integer magnitude ' +
        'in units of 10^-prec degrees (got ' + JSON.stringify(entry.mag) + ')');
    } else if (isInt(entry.prec) && entry.mag > 45 * pow10(entry.prec)) {
      errors.push(at + ': |angle| must be <= 45.0 degrees (1/8 of a ' +
        'diameter); mag ' + entry.mag + ' at prec ' + entry.prec + ' exceeds it');
    }
    if (ENTRY_KINDS.indexOf(entry.kind) !== -1 && isInt(entry.mag) &&
        !kindMagOk(entry.kind, entry.mag)) {
      errors.push(at + ': sign lives in the kind: kind ' + entry.kind +
        ' is inconsistent with magnitude ' +
        (isInt(entry.prec) ? fixedAngle(entry.mag, entry.prec) : entry.mag) +
        ' (d is 0.0 only; d-/d+/db- need a non-zero magnitude)');
    }
    if (entry.angle !== undefined) {
      if (typeof entry.angle !== 'number' || !isFinite(entry.angle) ||
          entry.angle < 0) {
        errors.push(at + ': angle must be the unsigned magnitude in ' +
          'degrees (sign lives in the kind; got ' +
          JSON.stringify(entry.angle) + ')');
      } else if (isInt(entry.mag) && isInt(entry.prec) &&
          Math.abs(entry.angle * pow10(entry.prec) - entry.mag) > 1e-9) {
        errors.push(at + ': angle ' + entry.angle +
          ' does not equal mag/10^prec (' + entry.mag + '/10^' +
          entry.prec + '); angles are integer magnitudes, no float drift');
      }
    }
    // Canonical state string must agree with tool/field/kind/mag/prec.
    var canonical = null;
    try { canonical = formatState(entry); } catch (e) { /* reported above */ }
    if (typeof entry.state !== 'string' || !parseState(entry.state)) {
      errors.push(at + ': state must be a legal Tool Radian state ' +
        '<tool>[f]<kind><angle> (got ' + JSON.stringify(entry.state) + ')');
    } else if (canonical && entry.state !== canonical) {
      errors.push(at + ': state ' + JSON.stringify(entry.state) +
        ' does not match tool/field/kind/mag/prec (' + canonical + ')');
    }
    if (!('value' in entry)) {
      errors.push(at + ': value is required (use null for none)');
    }
    // Field semantics: ordered members, derived state.
    if (entry.field === true) {
      if (!Array.isArray(entry.members) || !entry.members.length) {
        errors.push(at + ': field entries need ordered members: [state, ...]');
      } else {
        var badMember = entry.members.some(function (m) { return !parseState(m); });
        if (badMember) {
          errors.push(at + ': every field member must be a legal state string');
        } else if (canonical) {
          var derived = fieldState(entry.members, entry.prec);
          if (derived.state !== canonical) {
            errors.push(at + ': field state ' + canonical +
              ' is not the mean of its members (fieldState derives ' +
              derived.state + '; kind db/db- when members mix)');
          }
        }
      }
    } else if (entry.field === false && entry.members !== undefined &&
        (!Array.isArray(entry.members) || entry.members.length)) {
      errors.push(at + ': non-field entries must not carry members');
    }
    // Condensation / context fields (optional, validated when present).
    if (entry.count !== undefined && (!isInt(entry.count) || entry.count < 1)) {
      errors.push(at + ': count must be a positive integer (times seen)');
    }
    if (entry.src !== undefined && typeof entry.src !== 'string') {
      errors.push(at + ': src must be a string');
    }
    if (entry.provenance !== undefined &&
        PROVENANCES.indexOf(entry.provenance) === -1) {
      errors.push(at + ': provenance must be one of ' + PROVENANCES.join('|'));
    }
    ['affinityTool', 'seedTool'].forEach(function (k) {
      if (entry[k] !== undefined && TOOLS.indexOf(entry[k]) === -1) {
        errors.push(at + ': ' + k + ' must be one of ' + TOOLS.join('|'));
      }
    });
    if (entry.seedState !== undefined && !parseState(entry.seedState)) {
      errors.push(at + ': seedState must be a legal state string');
    }
    if (entry.shell !== undefined && SHELLS.indexOf(entry.shell) === -1) {
      errors.push(at + ': shell must be one of ' + SHELLS.join('|'));
    }
    if (entry.frp !== undefined && FRP_STAGES.indexOf(entry.frp) === -1) {
      errors.push(at + ': frp must be one of ' + FRP_STAGES.join('|'));
    }
    if (entry.emotion !== undefined && entry.emotion !== null &&
        !emotionOf(entry.emotion)) {
      errors.push(at + ': emotion must be a known emotion name or null');
    }
    if (entry.sigma !== undefined && entry.sigma !== null &&
        (!isInt(entry.sigma) || entry.sigma < -LIMIT || entry.sigma > LIMIT)) {
      errors.push(at + ': sigma must be integer signed tenths in -450..450 or null');
    }
    return { ok: errors.length === 0, errors: errors };
  }

  /* ---------------- training condensation / growth ---------------- */
  // Condense reference material into states (math -> grammar -> geometry
  // -> fiction): every character becomes a data-point entry, every
  // sequence a field entry. Repeats do not add entries, they only raise
  // count (the training file's n=; src= is carried per entry). Sharing
  // a state is allowed by default; with opt.separate, a data point
  // whose state is already held by different text gains decimal places
  // (up to 6) until its state is its own. Field entries stop growing
  // the entry set at opt.maxBytes of canonical JSON (default 200000,
  // as in ash-radian add()).

  function condenseInto(entries, text, opt) {
    opt = opt || {};
    if (!Array.isArray(entries)) {
      throw new Error('shell64-native: condenseInto expects an entries array');
    }
    var maxBytes = opt.maxBytes || 200000;
    var src = opt.src || '';
    var body = stripOuter(text).replace(/\s+/g, '');
    if (!body) return entries;
    var contexts = opt.contexts;
    if (opt.emotion || opt.shell || opt.reflex) {
      var ctx = { emotion: opt.emotion, shell: opt.shell, reflex: opt.reflex };
      contexts = function (ch) {
        var c = contextAngle(ch, ctx);
        return c === null ? null : [c];
      };
    }
    function textOf(entry) {
      return entry.value && typeof entry.value.text === 'string'
        ? entry.value.text : null;
    }
    function taken(state, textValue) {
      return entries.some(function (e) {
        return e.state === state && textOf(e) !== textValue;
      });
    }
    function bump(state, textValue, members, source) {
      var existing = entries.filter(function (e) {
        return e.state === state && textOf(e) === textValue;
      })[0];
      if (existing) {
        existing.count = (existing.count || 1) + 1;
        return existing;
      }
      var p = parseState(state);
      var rep = stripOuter(textValue).charAt(0);
      var detail = contextDetail(rep, {
        emotion: opt.emotion, shell: opt.shell, reflex: opt.reflex
      });
      var extra = {
        count: 1, src: source || '', provenance: 'condensed',
        emotion: opt.emotion || 'neutral',
        sigma: detail.angle === null ? 0 : detail.angle,
        frp: stageOf(rep)
      };
      if (detail.shell) extra.shell = detail.shell;
      if (members) extra.members = members;
      var entry = entryFromState(p,
        (p.field ? 'field:' : 'data:') + textValue,
        { text: textValue }, extra);
      entries.push(entry);
      return entry;
    }
    function place(textValue, build, source) {
      var built = build(1);
      for (var prec = 2; opt.separate && prec <= MAXPREC &&
           taken(built.state, textValue); prec++) {
        built = build(prec);
      }
      return bump(built.state, textValue, built.members, source);
    }
    body.split('').forEach(function (ch) {
      place(ch, function (prec) {
        return { state: encodeChar(ch, contexts, prec), members: null };
      }, '');
    });
    if (body.length > 1 && entriesBytes(entries) < maxBytes) {
      place('(' + body + ')', function (prec) {
        var enc = encode(body, contexts, prec);
        return { state: enc.field, members: enc.members };
      }, src);
    }
    return entries;
  }

  // condense(textOrTexts, opt) -> fresh entries array.
  function condense(textOrTexts, opt) {
    var entries = [];
    (Array.isArray(textOrTexts) ? textOrTexts : [textOrTexts])
      .forEach(function (t) { condenseInto(entries, t, opt); });
    return entries;
  }

  /* ---------------- chunk / manifest validation ---------------- */

  function validateChunk(chunk) {
    var errors = [];
    if (!isPlainObject(chunk)) {
      return { ok: false, errors: ['chunk: not an object'] };
    }
    var at = 'chunk ' + (typeof chunk.id === 'string' ? JSON.stringify(chunk.id) : '(no id)');
    if (typeof chunk.id !== 'string' || chunk.id.length === 0) {
      errors.push(at + ': id must be a non-empty string');
    }
    if (CHUNK_KINDS.indexOf(chunk.kind) === -1) {
      errors.push(at + ': kind must be one of ' + CHUNK_KINDS.join('|') +
        ' (got ' + JSON.stringify(chunk.kind) + ')');
    }
    if (chunk.family !== undefined &&
        TRAINING_FAMILIES.indexOf(chunk.family) === -1) {
      errors.push(at + ': family must be one of ' +
        TRAINING_FAMILIES.join('|') + ' (got ' +
        JSON.stringify(chunk.family) + ')');
    }
    if (!Array.isArray(chunk.entries)) {
      errors.push(at + ': entries must be an array');
    } else {
      var seenKeys = {};
      for (var i = 0; i < chunk.entries.length; i++) {
        var r = validateEntry(chunk.entries[i], at + ' entries[' + i + ']');
        for (var j = 0; j < r.errors.length; j++) errors.push(r.errors[j]);
        var key = chunk.entries[i] && chunk.entries[i].key;
        if (typeof key === 'string') {
          if (seenKeys[key]) {
            errors.push(at + ': duplicate entry key ' + JSON.stringify(key) +
              ' (repeats raise count, they do not add entries)');
          }
          seenKeys[key] = true;
        }
      }
    }
    return { ok: errors.length === 0, errors: errors };
  }

  function validateManifest(manifest) {
    var errors = [];
    if (!isPlainObject(manifest)) {
      return { ok: false, errors: ['manifest: not an object'] };
    }
    if (manifest.format !== MANIFEST_FORMAT) {
      errors.push('manifest: format must be ' + JSON.stringify(MANIFEST_FORMAT) +
        ' (got ' + JSON.stringify(manifest.format) + ')');
    }
    if (manifest.version !== VERSION) {
      errors.push('manifest: version must be ' + VERSION +
        ' (got ' + JSON.stringify(manifest.version) + ')');
    }
    if (!Array.isArray(manifest.chunks)) {
      errors.push('manifest: chunks must be an array');
    } else {
      var seen = {};
      manifest.chunks.forEach(function (meta, i) {
        var at = 'manifest chunks[' + i + ']';
        if (!isPlainObject(meta)) { errors.push(at + ': not an object'); return; }
        if (typeof meta.id !== 'string' || !meta.id) {
          errors.push(at + ': id must be a non-empty string');
        } else if (seen[meta.id]) {
          errors.push(at + ': duplicate chunk id ' + JSON.stringify(meta.id));
        } else {
          seen[meta.id] = true;
        }
        if (typeof meta.order !== 'number' || !isFinite(meta.order)) {
          errors.push(at + ': order must be a number');
        }
        if (CHUNK_KINDS.indexOf(meta.kind) === -1) {
          errors.push(at + ': kind must be one of ' + CHUNK_KINDS.join('|'));
        }
        if (typeof meta.states !== 'number' || meta.states < 0) {
          errors.push(at + ': states must be a non-negative number');
        }
        if (meta.checksum !== undefined &&
            (typeof meta.checksum !== 'string' || !/^[0-9a-f]{8}$/.test(meta.checksum))) {
          errors.push(at + ': checksum must be 8 lowercase hex digits (FNV-1a)');
        }
        if (meta.bytes !== undefined &&
            (typeof meta.bytes !== 'number' || meta.bytes < 0)) {
          errors.push(at + ': bytes must be a non-negative number');
        }
      });
    }
    if (!isPlainObject(manifest.assembly) || !Array.isArray(manifest.assembly.order)) {
      errors.push('manifest: assembly.order must be an array of chunk ids');
    } else if (Array.isArray(manifest.chunks)) {
      var ids = {};
      manifest.chunks.forEach(function (m) { if (m && m.id) ids[m.id] = true; });
      var seenOrder = {};
      manifest.assembly.order.forEach(function (id) {
        if (!ids[id]) {
          errors.push('manifest: assembly.order references unknown chunk ' +
            JSON.stringify(id));
        }
        if (seenOrder[id]) {
          errors.push('manifest: assembly.order repeats chunk ' + JSON.stringify(id));
        }
        seenOrder[id] = true;
      });
      manifest.chunks.forEach(function (m) {
        if (m && m.id && !seenOrder[m.id]) {
          errors.push('manifest: chunk ' + JSON.stringify(m.id) +
            ' is missing from assembly.order');
        }
      });
    }
    return { ok: errors.length === 0, errors: errors };
  }

  function assertValid(result, what) {
    if (!result.ok) {
      throw new Error('shell64-native: invalid ' + what + ': ' + result.errors.join('; '));
    }
  }

  /* ---------------- build / assemble / split (container unchanged) --- */

  function buildManifest(chunks, opts) {
    opts = opts || {};
    if (!Array.isArray(chunks)) {
      throw new Error('shell64-native: buildManifest expects an array of chunks');
    }
    var seen = {};
    var metas = chunks.map(function (chunk, i) {
      assertValid(validateChunk(chunk), 'chunk');
      if (seen[chunk.id]) {
        throw new Error('shell64-native: duplicate chunk id ' + JSON.stringify(chunk.id));
      }
      seen[chunk.id] = true;
      return {
        id: chunk.id,
        order: i,
        kind: chunk.kind,
        states: chunk.entries.length,
        checksum: entriesChecksum(chunk.entries),
        bytes: entriesBytes(chunk.entries)
      };
    });
    return {
      format: MANIFEST_FORMAT,
      version: VERSION,
      created: opts.created || new Date().toISOString(),
      chunks: metas,
      assembly: { order: metas.map(function (m) { return m.id; }) }
    };
  }

  function normalizeChunksById(chunksById) {
    var map = {};
    if (Array.isArray(chunksById)) {
      chunksById.forEach(function (c) { if (c && c.id) map[c.id] = c; });
    } else if (isPlainObject(chunksById)) {
      Object.keys(chunksById).forEach(function (id) { map[id] = chunksById[id]; });
    }
    return map;
  }

  /*
   * assemble(manifest, chunksById) -> single shell64 index object:
   *   { format: 'shell64-index', version: 1, created,
   *     states: [ entry, ... ]            (in assembly order),
   *     counts: { chunks, states, byTool, byKind, byChunkKind } }
   * Verifies manifest shape, assembly order, each chunk's validity, state
   * count, byte count and FNV-1a checksum (when present in the manifest).
   */
  function assemble(manifest, chunksById) {
    assertValid(validateManifest(manifest), 'manifest');
    var byId = normalizeChunksById(chunksById);
    var metaById = {};
    manifest.chunks.forEach(function (m) { metaById[m.id] = m; });

    var byDeclaredOrder = manifest.chunks.slice()
      .sort(function (a, b) { return a.order - b.order; })
      .map(function (m) { return m.id; });
    for (var i = 0; i < byDeclaredOrder.length; i++) {
      if (byDeclaredOrder[i] !== manifest.assembly.order[i]) {
        throw new Error('shell64-native: assembly.order does not match chunk order at ' +
          'position ' + i + ' (assembly has ' +
          JSON.stringify(manifest.assembly.order[i]) + ', chunk order implies ' +
          JSON.stringify(byDeclaredOrder[i]) + ')');
      }
    }

    var states = [];
    var byTool = {}, byKind = {}, byChunkKind = {};
    TOOLS.forEach(function (t) { byTool[t] = 0; });
    ENTRY_KINDS.forEach(function (k) { byKind[k] = 0; });

    manifest.assembly.order.forEach(function (id) {
      var chunk = byId[id];
      if (!chunk) {
        throw new Error('shell64-native: missing chunk ' + JSON.stringify(id));
      }
      assertValid(validateChunk(chunk), 'chunk');
      if (chunk.id !== id) {
        throw new Error('shell64-native: chunk id mismatch: manifest expects ' +
          JSON.stringify(id) + ', chunk says ' + JSON.stringify(chunk.id));
      }
      var meta = metaById[id];
      if (meta.kind !== chunk.kind) {
        throw new Error('shell64-native: chunk ' + JSON.stringify(id) +
          ' kind mismatch: manifest ' + JSON.stringify(meta.kind) +
          ', chunk ' + JSON.stringify(chunk.kind));
      }
      if (meta.states !== chunk.entries.length) {
        throw new Error('shell64-native: chunk ' + JSON.stringify(id) +
          ' states mismatch: manifest ' + meta.states +
          ', chunk has ' + chunk.entries.length);
      }
      if (meta.checksum !== undefined) {
        var actual = entriesChecksum(chunk.entries);
        if (actual !== meta.checksum) {
          throw new Error('shell64-native: chunk ' + JSON.stringify(id) +
            ' checksum mismatch: manifest ' + meta.checksum + ', computed ' + actual);
        }
      }
      if (meta.bytes !== undefined) {
        var actualBytes = entriesBytes(chunk.entries);
        if (actualBytes !== meta.bytes) {
          throw new Error('shell64-native: chunk ' + JSON.stringify(id) +
            ' bytes mismatch: manifest ' + meta.bytes + ', computed ' + actualBytes);
        }
      }
      byChunkKind[chunk.kind] = (byChunkKind[chunk.kind] || 0) + chunk.entries.length;
      chunk.entries.forEach(function (entry) {
        states.push(JSON.parse(canonicalJSON(entry)));
        byTool[entry.tool]++;
        byKind[entry.kind]++;
      });
    });

    return {
      format: INDEX_FORMAT,
      version: VERSION,
      created: new Date().toISOString(),
      states: states,
      counts: {
        chunks: manifest.assembly.order.length,
        states: states.length,
        byTool: byTool,
        byKind: byKind,
        byChunkKind: byChunkKind
      }
    };
  }

  /*
   * splitIndex(index, maxEntriesPerChunk[, opts]) -> { chunks, manifest }
   * Inverse of assemble(): slices index.states into chunks of at most
   * maxEntriesPerChunk entries. opts: { kind (default 'state'),
   * family, idPrefix (default 'chunk-'), created }.
   */
  function splitIndex(index, maxEntriesPerChunk, opts) {
    opts = opts || {};
    if (!isPlainObject(index) || !Array.isArray(index.states)) {
      throw new Error('shell64-native: splitIndex expects an index object with a states array');
    }
    var max = Math.floor(Number(maxEntriesPerChunk));
    if (!isFinite(max) || max < 1) {
      throw new Error('shell64-native: maxEntriesPerChunk must be a positive integer');
    }
    var kind = opts.kind || 'state';
    if (CHUNK_KINDS.indexOf(kind) === -1) {
      throw new Error('shell64-native: chunk kind must be one of ' + CHUNK_KINDS.join('|'));
    }
    var family = opts.family || CHUNK_KIND_FAMILIES[kind].family;
    if (TRAINING_FAMILIES.indexOf(family) === -1) {
      throw new Error('shell64-native: family must be one of ' + TRAINING_FAMILIES.join('|'));
    }
    var prefix = typeof opts.idPrefix === 'string' ? opts.idPrefix : 'chunk-';
    var chunks = [];
    for (var start = 0, n = 1; start < index.states.length; start += max, n++) {
      var slice = index.states.slice(start, start + max);
      slice.forEach(function (entry, i) {
        assertValid(validateEntry(entry, 'states[' + (start + i) + ']'), 'entry');
      });
      var num = String(n);
      while (num.length < 4) num = '0' + num;
      chunks.push({
        id: prefix + num,
        kind: kind,
        family: family,
        entries: slice.map(function (e) { return JSON.parse(canonicalJSON(e)); })
      });
    }
    if (chunks.length === 0) {
      chunks.push({ id: prefix + '0001', kind: kind, family: family, entries: [] });
    }
    return { chunks: chunks, manifest: buildManifest(chunks, opts) };
  }

  var api = {
    TOOLS: TOOLS.slice(),
    TOOL_NAMES: TOOL_NAMES,
    ENTRY_KINDS: ENTRY_KINDS.slice(),
    CHUNK_KINDS: CHUNK_KINDS.slice(),
    TRAINING_FAMILIES: TRAINING_FAMILIES.slice(),
    CHUNK_KIND_FAMILIES: CHUNK_KIND_FAMILIES,
    SHELLS: SHELLS.slice(),
    SHELL_HIERARCHY: SHELL_HIERARCHY.slice(),
    SHELL_NAMES: SHELL_NAMES,
    FRP_STAGES: FRP_STAGES.slice(),
    EMOTIONS: EMOTIONS,
    ANGLE_MIN: ANGLE_MIN,
    ANGLE_MAX: ANGLE_MAX,
    LIMIT: LIMIT,
    MAXPREC: MAXPREC,
    MANIFEST_FORMAT: MANIFEST_FORMAT,
    INDEX_FORMAT: INDEX_FORMAT,
    VERSION: VERSION,
    canonicalJSON: canonicalJSON,
    fnv1a: fnv1a,
    entriesChecksum: entriesChecksum,
    entriesBytes: entriesBytes,
    chunkChecksum: chunkChecksum,
    parseState: parseState,
    formatState: formatState,
    makeState: makeState,
    seed: seed,
    stageOf: stageOf,
    checkpoints: checkpoints,
    emotionOf: emotionOf,
    contextDetail: contextDetail,
    contextAngle: contextAngle,
    assignAngle: assignAngle,
    assign: assign,
    encodeChar: encodeChar,
    fieldState: fieldState,
    encode: encode,
    entryFromState: entryFromState,
    condense: condense,
    condenseInto: condenseInto,
    validateEntry: validateEntry,
    validateChunk: validateChunk,
    validateManifest: validateManifest,
    buildManifest: buildManifest,
    assemble: assemble,
    splitIndex: splitIndex
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  if (global) {
    global.Shell64Native = api;
  }
})(typeof window !== 'undefined' ? window :
   (typeof globalThis !== 'undefined' ? globalThis : this));
