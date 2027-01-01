/*
 * shell64-decoder.js — dependency-free JS decoder for Ergo ".s64c"
 * (Shell64 exact condensed profile, tools/transmute SPEC.md section 12
 * in DART-Skyboard/shell64).
 *
 * Plain classic script, no dependencies. Browser: window.Shell64Decoder.
 * Node: module.exports. Load order does not matter; autumn-connectors.js
 * reads window.Shell64Decoder dynamically when converseErgo() is called.
 *
 * Format recap (all offsets absolute in the shard file):
 *   0   8 bytes  magic "S64RVC" 0x00 0x01
 *   8   8 bytes  uint64 LE header length H
 *   16  H bytes  UTF-8 JSON header (space-padded to body_offset, 4 MiB)
 *   body         per-tensor payloads, 64-byte aligned, header offsets
 *
 * Each weight is one Tool Radian state <tool>[f]<kind><angle>, packed
 * tool(3)|field(1)|kind(2)|angle(angleBits), angle stored as
 * angleUnits + 45*10^prec. States are concatenated MSB-first-per-state
 * into a little-endian bit stream (state i at bits [i*B, (i+1)*B)).
 *
 * Tensor codings:
 *   "ans"    dictionary of distinct states (ascending, packed as above)
 *            + one uint64 LE occurrence count per entry + dictionary-id
 *            streams, one independent rANS stream per chunk
 *            (chunk_states = 2^24 in production shards).
 *   "direct" plain packed state stream in chunks (F32 tensors).
 *
 * The rANS streams are constriction's stream.stack.AnsCoder
 * (Word=u32, State=u64, PRECISION=24) with
 * stream.model.Categorical(counts/sum(counts), perfect=False),
 * encode_reverse. This file re-implements that coder exactly:
 *   - model: free = 2^24 - K; p_i = count_i / sum(counts) (float64);
 *     normalization = sum(p_i) left-to-right; scale = free/normalization;
 *     cum_i = trunc(cumulative_p_before_i * scale) + i; cum_K = 2^24.
 *     (constriction's fast_quantized_cdf; the "+i" leak guarantees every
 *     dictionary entry a nonzero frequency.)
 *   - decode: q = state mod 2^24; symbol = interval containing q;
 *     state = (state >> 24) * freq + (q - cum);
 *     if state < 2^32, refill state = (state << 32) | next word popped
 *     from the END of the chunk's word array. The initial state is
 *     popped the same way (last word first, shifting in earlier words
 *     until state >= 2^32 or words run out).
 *   - a correctly decoded chunk ends with state == 0 and no words left
 *     (constriction's is_empty); decodeAnsWords reports that as `empty`.
 *
 * State arithmetic uses BigInt (exact u64). Measured ~125 ns/symbol in
 * Node 24, i.e. ~2 s for a full 16.7M-state chunk; no WASM needed.
 *
 * Range access: createErgoClient({ baseUrl, fetchImpl }) fetches only
 * the byte ranges it needs (header, dictionary+counts, one chunk).
 * Note an ANS chunk must be fetched whole to decode any of it in this
 * version: decoding consumes words from the tail, and refills walk
 * backwards through the whole chunk. A production MXFP4 chunk is
 * ~7-8 MB; a BF16 chunk ~22 MB. planLookup()/converse() report the
 * byte cost before fetching. Direct-coded tensors can be partially
 * fetched (only the packed bytes for the states requested).
 */
(function (global) {
  'use strict';

  var MAGIC = [0x53, 0x36, 0x34, 0x52, 0x56, 0x43, 0x00, 0x01]; // S64RVC\0\1
  var TOOLS = 'mpehskr'; // code = index: m=0 p=1 e=2 h=3 s=4 k=5 r=6
  var TOOL_NAMES = {
    m: 'Maze', p: 'Puzzle', e: 'Envelope', h: 'Hammer',
    s: 'Stick', k: 'Knife', r: 'Scissors'
  };
  var KIND_TEXT = ['d', 'd-', 'd+', 'db'];
  var PRECISION = 24;
  var TOTAL_FREQ = 1 << PRECISION; // 16777216
  var MXFP4_LADDER = [0, 0.5, 1, 1.5, 2, 3, 4, 6];

  function fail(msg) { throw new Error('shell64-decoder: ' + msg); }

  function toBytes(buf) {
    if (buf instanceof Uint8Array) return buf;
    if (buf instanceof ArrayBuffer) return new Uint8Array(buf);
    if (ArrayBuffer.isView(buf)) {
      return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
    }
    fail('expected Uint8Array/ArrayBuffer');
  }

  /* ---------------- header ---------------- */

  // bytes: at least the first 16 bytes. Returns header byte length H.
  function headerLength(bytes) {
    bytes = toBytes(bytes);
    if (bytes.length < 16) fail('need at least 16 bytes for .s64c prefix');
    for (var i = 0; i < 8; i++) {
      if (bytes[i] !== MAGIC[i]) {
        fail('bad magic (not a .s64c file): ' +
          Array.prototype.map.call(bytes.subarray(0, 8), function (b) {
            return ('0' + b.toString(16)).slice(-2);
          }).join(' '));
      }
    }
    var view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    var h = view.getBigUint64(8, true);
    if (h > BigInt(Number.MAX_SAFE_INTEGER)) fail('header length too large');
    return Number(h);
  }

  // bytes: at least 16 + H bytes (extra trailing bytes are ignored).
  function parseHeader(bytes) {
    bytes = toBytes(bytes);
    var h = headerLength(bytes);
    if (bytes.length < 16 + h) {
      fail('truncated header: have ' + bytes.length +
        ' bytes, need ' + (16 + h));
    }
    var json = new TextDecoder('utf-8').decode(bytes.subarray(16, 16 + h));
    var header = JSON.parse(json);
    if (!header || typeof header !== 'object' || !header.tensors) {
      fail('header JSON has no tensors object');
    }
    return header;
  }

  /* ---------------- packed states ---------------- */

  function packedLength(n, bits) { return Math.ceil(n * bits / 8); }

  // Unpack n states of `bits` bits from a little-endian bit stream.
  // Returns Float64Array of exact integers (state_bits <= 39 in practice).
  function unpackStates(bytes, n, bits) {
    bytes = toBytes(bytes);
    var need = packedLength(n, bits);
    if (bytes.length < need) {
      fail('packed state stream truncated: have ' + bytes.length +
        ' bytes, need ' + need);
    }
    var out = new Float64Array(n);
    if (bits === 16) {
      var view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      for (var i = 0; i < n; i++) out[i] = view.getUint16(i * 2, true);
      return out;
    }
    var mask = Math.pow(2, bits);
    for (var j = 0; j < n; j++) {
      var bitPos = j * bits;
      var bytePos = bitPos >> 3;
      var shift = bitPos & 7;
      // Read up to 6 bytes little-endian (< 2^48, exact in float64).
      var v = 0;
      var span = Math.ceil((bits + shift) / 8);
      for (var k = span - 1; k >= 0; k--) {
        v = v * 256 + (bytes[bytePos + k] || 0);
      }
      out[j] = Math.floor(v / Math.pow(2, shift)) % mask;
    }
    return out;
  }

  // Inverse of unpackStates (used by tests / tooling, not by decoding).
  function packStates(states, bits) {
    var n = states.length;
    var out = new Uint8Array(packedLength(n, bits));
    for (var i = 0; i < n; i++) {
      var bitPos = i * bits;
      var bytePos = bitPos >> 3;
      var shift = bitPos & 7;
      var v = states[i] * Math.pow(2, shift); // < 2^(bits+7), exact
      var span = Math.ceil((bits + shift) / 8);
      for (var k = 0; k < span; k++) {
        out[bytePos + k] |= Math.floor(v / Math.pow(256, k)) % 256;
      }
    }
    return out;
  }

  /* ---------------- state <-> (sign, magnitude code) ---------------- */

  function stateText(toolCode, kind, angleUnits, prec, field) {
    var u = Math.pow(10, prec);
    var a = Math.abs(angleUnits);
    var k = KIND_TEXT[kind] + (kind === 3 && angleUnits < 0 ? '-' : '');
    var frac = String(a % u);
    while (frac.length < prec) frac = '0' + frac;
    return TOOLS[toolCode] + (field ? 'f' : '') + k +
      Math.floor(a / u) + '.' + frac;
  }

  /*
   * Decode one packed state under a tensor rule (header rule object:
   * {base, top, step, prec, bands, tools, angle_bits, state_bits}).
   * toolLetter is the tensor's role tool. Mirrors the reference
   * decoder's legality checks; illegal states get illegal=true and a
   * reason, but sign/mag are still returned best-effort.
   */
  function decodeState(state, rule, toolLetter) {
    var ab = rule.angle_bits;
    var lim = 45 * Math.pow(10, rule.prec);
    var bands = rule.bands || 1;
    var toolCode = Math.floor(state / Math.pow(2, ab + 3)) % 8;
    var field = Math.floor(state / Math.pow(2, ab + 2)) % 2;
    var kind = Math.floor(state / Math.pow(2, ab)) % 4;
    var angleUnits = (state % Math.pow(2, ab)) - lim;
    var units = Math.abs(angleUnits);
    var roleCode = TOOLS.indexOf(toolLetter);
    var zero = kind === 0 || (kind === 3 && angleUnits === 0);
    var reasons = [];
    if (units > lim) reasons.push('|angle| > 45deg');
    if (kind === 0 && angleUnits !== 0) reasons.push('d with nonzero angle');
    if (kind === 1 && angleUnits >= 0) reasons.push('d- with angle >= 0');
    if (kind === 2 && angleUnits <= 0) reasons.push('d+ with angle <= 0');
    if (zero && (field !== 0 || toolCode !== roleCode)) {
      reasons.push('zero state with field/tool mismatch');
    }
    var sign, mag, band = 0;
    if (bands === 1) {
      if (toolCode !== roleCode) reasons.push('tool mismatch');
      if (field !== 0) reasons.push('field set in single-band tensor');
      if (kind === 3 && angleUnits !== 0) {
        reasons.push('db nonzero in single-band tensor');
      }
      if (units % rule.step !== 0) reasons.push('angle not multiple of step');
      mag = units > 0 ? units / rule.step + rule.base - 1 : 0;
      sign = (kind === 1 || kind === 3) ? 1 : 0;
    } else {
      var tools = rule.tools || [toolLetter];
      var ti = tools.indexOf(TOOLS[toolCode]);
      if (ti < 0) reasons.push('tool not in rule.tools');
      band = 4 * Math.max(ti, 0) + (kind === 3 ? 1 : 0) + 2 * field;
      if (!zero && band >= bands) reasons.push('band out of range');
      mag = zero ? 0 : rule.top - (band * lim + lim - units);
      if (!zero && mag < rule.base) reasons.push('magnitude below base');
      sign = zero ? (kind === 3 ? 1 : 0) : (angleUnits < 0 ? 1 : 0);
    }
    return {
      state: state,
      tool: TOOLS[toolCode],
      toolName: TOOL_NAMES[TOOLS[toolCode]] || null,
      field: field === 1,
      kind: KIND_TEXT[kind] + (kind === 3 && angleUnits < 0 ? '-' : ''),
      kindCode: kind,
      angleUnits: angleUnits,
      angleDegrees: angleUnits / Math.pow(10, rule.prec),
      band: band,
      sign: sign,
      mag: mag,
      illegal: reasons.length > 0,
      illegalReasons: reasons,
      text: stateText(toolCode, kind, angleUnits, rule.prec, field === 1)
    };
  }

  // Encode (sign, mag) to a packed state; inverse of decodeState.
  function encodeState(sign, mag, rule, toolLetter) {
    var ab = rule.angle_bits;
    var lim = 45 * Math.pow(10, rule.prec);
    var bands = rule.bands || 1;
    var roleCode = TOOLS.indexOf(toolLetter);
    var nz = mag !== 0;
    var neg = sign !== 0;
    var units, kind, field, toolCode;
    if (bands === 1) {
      units = nz ? (mag - rule.base + 1) * rule.step : 0;
      kind = nz ? (neg ? 1 : 2) : (neg ? 3 : 0);
      field = 0;
      toolCode = roleCode;
    } else {
      var r = nz ? rule.top - mag : 0;
      var band = Math.floor(r / lim);
      units = nz ? lim - (r % lim) : 0;
      var kb = band % 4;
      kind = nz ? (kb & 1 ? 3 : (neg ? 1 : 2)) : (neg ? 3 : 0);
      field = nz ? (kb >> 1) : 0;
      var tools = rule.tools || [toolLetter];
      toolCode = TOOLS.indexOf(tools[nz ? Math.floor(band / 4) : 0]);
    }
    var ang = lim + (nz && neg ? -units : units);
    return toolCode * Math.pow(2, ab + 3) + field * Math.pow(2, ab + 2) +
      kind * Math.pow(2, ab) + ang;
  }

  /* ---------------- (sign, mag) -> source value / bytes ---------------- */

  var _fview = new DataView(new ArrayBuffer(4));
  function floatFromBits(bits) {
    _fview.setUint32(0, bits >>> 0, false);
    return _fview.getFloat32(0, false);
  }

  // Numeric value of one weight. For mxfp4_e2m1 this is the unscaled
  // ladder value; multiply by the block's e8m0 scale (separate tensor,
  // see header block_scale) for the true weight.
  function valueFromSignMag(dtype, sign, mag) {
    switch (dtype) {
      case 'mxfp4_e2m1':
        return (sign ? -1 : 1) * MXFP4_LADDER[mag];
      case 'e8m0':
        return mag - 1 === 255 ? NaN : Math.pow(2, mag - 1 - 127);
      case 'bf16':
        return floatFromBits(((sign << 15) | mag) << 16);
      case 'f32':
        return floatFromBits(sign * 2147483648 + mag);
      default:
        fail('unknown source_dtype ' + dtype);
    }
  }

  // Reconstruct original source bytes from sign/mag arrays (exact
  // inverse of the converter's split; used for byte-for-byte checks).
  function sourceBytes(dtype, signs, mags) {
    var n = signs.length;
    var out, view, i;
    if (dtype === 'bf16') {
      out = new Uint8Array(n * 2);
      view = new DataView(out.buffer);
      for (i = 0; i < n; i++) {
        view.setUint16(i * 2, (signs[i] << 15) | mags[i], true);
      }
      return out;
    }
    if (dtype === 'f32') {
      out = new Uint8Array(n * 4);
      view = new DataView(out.buffer);
      for (i = 0; i < n; i++) {
        view.setUint32(i * 4, signs[i] * 2147483648 + mags[i], true);
      }
      return out;
    }
    if (dtype === 'e8m0') {
      out = new Uint8Array(n);
      for (i = 0; i < n; i++) out[i] = mags[i] - 1;
      return out;
    }
    if (dtype === 'mxfp4_e2m1') {
      if (n % 2) fail('mxfp4 state count must be even');
      out = new Uint8Array(n / 2);
      for (i = 0; i < n; i += 2) {
        out[i / 2] = ((signs[i] << 3) | mags[i]) |
          (((signs[i + 1] << 3) | mags[i + 1]) << 4);
      }
      return out;
    }
    fail('unknown source_dtype ' + dtype);
  }

  /* ---------------- rANS (constriction AnsCoder) ---------------- */

  /*
   * Build the categorical model from dictionary occurrence counts,
   * exactly as Categorical(counts/sum(counts), perfect=False) does.
   * counts: array-like of numbers (exact integers < 2^53).
   * Returns {entries, cum:Uint32Array(K+1), freq:Uint32Array(K)}.
   */
  function buildModel(counts) {
    var K = counts.length;
    if (K < 2) fail('ANS model needs at least 2 dictionary entries');
    if (K >= TOTAL_FREQ) fail('dictionary too large for 24-bit model');
    var total = 0;
    var i;
    for (i = 0; i < K; i++) total += Number(counts[i]);
    if (!(total > 0)) fail('counts sum to zero');
    var probs = new Float64Array(K);
    for (i = 0; i < K; i++) probs[i] = Number(counts[i]) / total;
    var normalization = 0;
    for (i = 0; i < K; i++) normalization += probs[i]; // left-to-right
    var scale = (TOTAL_FREQ - K) / normalization;
    var cum = new Uint32Array(K + 1);
    var cumulative = 0;
    for (i = 0; i < K; i++) {
      cum[i] = Math.trunc(cumulative * scale) + i;
      cumulative += probs[i];
    }
    cum[K] = TOTAL_FREQ;
    var freq = new Uint32Array(K);
    for (i = 0; i < K; i++) {
      freq[i] = cum[i + 1] - cum[i];
      if (freq[i] === 0) fail('zero frequency at entry ' + i);
    }
    return { entries: K, cum: cum, freq: freq, totalCount: total };
  }

  function lookupTable(model) {
    if (model._lookup) return model._lookup;
    var K = model.entries;
    var table = new Uint32Array(65536);
    var s = 0;
    for (var t = 0; t < 65536; t++) {
      var q = t << 8;
      while (s < K - 1 && model.cum[s + 1] <= q) s++;
      table[t] = s;
    }
    model._lookup = table;
    return table;
  }

  /*
   * Decode n dictionary ids from one ANS chunk.
   * words: Uint32Array of the chunk's little-endian u32 words, in file
   * order. model: from buildModel(counts).
   * Returns {ids:Uint32Array, empty:boolean, wordsLeft:number}.
   * empty === true is the reference decoder's integrity check: the
   * stream was consumed exactly. A flipped/corrupt word almost always
   * makes empty false (and garbles ids from some point on).
   */
  function decodeAnsWords(words, model, n) {
    if (!(words instanceof Uint32Array)) {
      fail('decodeAnsWords expects Uint32Array words');
    }
    var K = model.entries;
    var cum = model.cum;
    var freq = model.freq;
    if (!model._freqBig) {
      model._freqBig = Array.prototype.map.call(freq, function (f) {
        return BigInt(f);
      });
    }
    var freqBig = model._freqBig;
    var table = K > 64 ? lookupTable(model) : null;
    var ids = new Uint32Array(n);
    var idx = words.length - 1;
    var state = 0n;
    if (idx >= 0) {
      if (words[idx] === 0) fail('ANS chunk ends in a zero word (corrupt?)');
      state = BigInt(words[idx--]);
      while (state < 4294967296n && idx >= 0) {
        state = (state << 32n) | BigInt(words[idx--]);
      }
    }
    for (var i = 0; i < n; i++) {
      var q = Number(state & 0xFFFFFFn);
      var s;
      if (table) {
        s = table[q >> 8];
        while (cum[s + 1] <= q) s++;
      } else {
        var lo = 0, hi = K - 1;
        while (lo < hi) {
          var mid = (lo + hi + 1) >> 1;
          if (cum[mid] <= q) lo = mid; else hi = mid - 1;
        }
        s = lo;
      }
      ids[i] = s;
      state = (state >> 24n) * freqBig[s] + BigInt(q - cum[s]);
      if (state < 4294967296n && idx >= 0) {
        state = (state << 32n) | BigInt(words[idx--]);
      }
    }
    return { ids: ids, empty: state === 0n && idx < 0, wordsLeft: idx + 1 };
  }

  /*
   * Encode ids to ANS words (encode_reverse). Not needed for decoding;
   * provided for tests/tooling and to make the symmetry auditable.
   */
  function encodeAnsWords(ids, model) {
    var cum = model.cum;
    var freq = model.freq;
    var bulk = [];
    var state = 0n;
    for (var i = ids.length - 1; i >= 0; i--) {
      var s = ids[i];
      var f = BigInt(freq[s]);
      if ((state >> 40n) >= f) {
        bulk.push(Number(state & 0xFFFFFFFFn));
        state >>= 32n;
      }
      state = ((state / f) << 24n) + BigInt(cum[s]) + (state % f);
    }
    var chunks = [];
    while (state > 0n) {
      chunks.push(Number(state & 0xFFFFFFFFn));
      state >>= 32n;
    }
    return new Uint32Array(bulk.concat(chunks));
  }

  function wordsFromBytes(bytes) {
    bytes = toBytes(bytes);
    if (bytes.length % 4) fail('ANS chunk byte length not multiple of 4');
    var out = new Uint32Array(bytes.length / 4);
    var view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    for (var i = 0; i < out.length; i++) out[i] = view.getUint32(i * 4, true);
    return out;
  }

  function countsFromBytes(bytes, entries) {
    bytes = toBytes(bytes);
    if (bytes.length < entries * 8) fail('counts region truncated');
    var view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    var out = new Float64Array(entries);
    for (var i = 0; i < entries; i++) {
      var c = view.getBigUint64(i * 8, true);
      if (c > BigInt(Number.MAX_SAFE_INTEGER)) fail('count too large');
      out[i] = Number(c);
    }
    return out;
  }

  /* ---------------- in-memory shard decoding ---------------- */

  function tensorEntry(header, name) {
    var e = header.tensors[name];
    if (!e) fail('no tensor named ' + name);
    return e;
  }

  // Dictionary states + counts from a whole-shard byte array.
  function dictionaryFromBytes(bytes, header, name) {
    bytes = toBytes(bytes);
    var e = tensorEntry(header, name);
    if (e.coding !== 'ans') fail(name + ' is not ans-coded');
    var d = e.dict;
    var states = unpackStates(
      bytes.subarray(d.offset, d.offset + d.nbytes),
      d.entries, e.rule.state_bits);
    var counts = countsFromBytes(
      bytes.subarray(d.counts_offset, d.counts_offset + d.entries * 8),
      d.entries);
    return { states: states, counts: counts };
  }

  /*
   * Decode one chunk of a tensor from a whole-shard byte array.
   * Returns {states:Float64Array, ids:Uint32Array|null, empty:boolean|null}
   * (ids/empty only for ans coding; empty is the integrity check).
   */
  function decodeChunkFromBytes(bytes, header, name, chunkIndex) {
    bytes = toBytes(bytes);
    var e = tensorEntry(header, name);
    var c = e.chunks[chunkIndex];
    if (!c) fail(name + ' has no chunk ' + chunkIndex);
    if (e.coding === 'direct') {
      return {
        states: unpackStates(bytes.subarray(c.offset, c.offset + c.nbytes),
          c.states, e.rule.state_bits),
        ids: null, empty: null
      };
    }
    var dict = dictionaryFromBytes(bytes, header, name);
    if (dict.states.length === 1) {
      var only = new Float64Array(c.states).fill(dict.states[0]);
      return { states: only, ids: new Uint32Array(c.states), empty: true };
    }
    var model = buildModel(dict.counts);
    var words = wordsFromBytes(
      bytes.subarray(c.offset, c.offset + c.words * 4));
    var decoded = decodeAnsWords(words, model, c.states);
    var states = new Float64Array(c.states);
    for (var i = 0; i < c.states; i++) states[i] = dict.states[decoded.ids[i]];
    return { states: states, ids: decoded.ids, empty: decoded.empty };
  }

  // Decode a whole tensor (all chunks) from a whole-shard byte array.
  // Only sensible for small tensors / tests; production tensors have
  // billions of states. Use the range client + chunk APIs otherwise.
  function decodeTensorFromBytes(bytes, header, name) {
    var e = tensorEntry(header, name);
    var states = new Float64Array(e.states);
    var pos = 0;
    var allEmpty = true;
    for (var i = 0; i < e.chunks.length; i++) {
      var chunk = decodeChunkFromBytes(bytes, header, name, i);
      states.set(chunk.states, pos);
      pos += chunk.states.length;
      if (chunk.empty === false) allEmpty = false;
    }
    if (pos !== e.states) fail('chunk state total mismatch for ' + name);
    return { states: states, empty: allEmpty };
  }

  // states -> {signs, mags, values, illegalCount} under the tensor rule.
  function statesToValues(states, entry) {
    var n = states.length;
    var signs = new Uint8Array(n);
    var mags = new Float64Array(n);
    var values = new Float64Array(n);
    var illegal = 0;
    for (var i = 0; i < n; i++) {
      var d = decodeState(states[i], entry.rule, entry.tool);
      signs[i] = d.sign;
      mags[i] = d.mag;
      values[i] = valueFromSignMag(entry.source_dtype, d.sign, d.mag);
      if (d.illegal) illegal++;
    }
    return { signs: signs, mags: mags, values: values, illegalCount: illegal };
  }

  /* ---------------- range-fetch client ---------------- */

  function joinUrl(base, path) {
    if (/^https?:\/\//i.test(path)) return path;
    return String(base).replace(/\/?$/, '/') + String(path).replace(/^\/+/, '');
  }

  /*
   * createErgoClient({ baseUrl, fetchImpl })
   * baseUrl: resolve base of the bucket, e.g.
   *   https://huggingface.co/buckets/<owner>/<bucket>/resolve/
   * Shard paths are then like "shell64/model-00003-of-00065.s64c"
   * (whatever shell64/index.json names). fetchImpl defaults to global
   * fetch. All fetches are Range requests; a 200 (range ignored) is
   * only accepted when the body is no larger than requested, so a
   * multi-GB shard is never pulled down by accident.
   */
  function createErgoClient(options) {
    options = options || {};
    var baseUrl = options.baseUrl || '';
    var fetchImpl = options.fetchImpl ||
      (typeof fetch === 'function' ? fetch : null);
    if (!fetchImpl) fail('no fetch implementation available');
    var headerCache = {};
    var dictCache = {};
    var bytesFetched = 0;

    function fetchRange(path, offset, length) {
      var url = joinUrl(baseUrl, path);
      return fetchImpl(url, {
        headers: { Range: 'bytes=' + offset + '-' + (offset + length - 1) }
      }).then(function (res) {
        if (res.status !== 206 && res.status !== 200) {
          fail('range fetch HTTP ' + res.status + ' for ' + url);
        }
        return res.arrayBuffer().then(function (buf) {
          var bytes = new Uint8Array(buf);
          bytesFetched += bytes.length;
          if (res.status === 200) {
            if (bytes.length > length) {
              fail('server ignored Range and returned ' + bytes.length +
                ' bytes for a ' + length + '-byte request (' + url + ')');
            }
            return bytes;
          }
          if (bytes.length !== length) {
            fail('range fetch returned ' + bytes.length +
              ' bytes, expected ' + length + ' (' + url + ')');
          }
          return bytes;
        });
      });
    }

    function fetchIndex(indexPath) {
      var url = joinUrl(baseUrl, indexPath || 'shell64/index.json');
      return fetchImpl(url, { headers: { Accept: 'application/json' } })
        .then(function (res) {
          if (!res.ok) fail('index fetch HTTP ' + res.status + ' for ' + url);
          return res.json();
        });
    }

    function fetchShardHeader(path) {
      if (headerCache[path]) return Promise.resolve(headerCache[path]);
      return fetchRange(path, 0, 16).then(function (prefix) {
        var h = headerLength(prefix);
        return fetchRange(path, 16, h);
      }).then(function (headerBytes) {
        // Reassemble prefix+header for parseHeader.
        var full = new Uint8Array(16 + headerBytes.length);
        // Magic/length were validated by headerLength; rebuild them.
        full.set(MAGIC, 0);
        new DataView(full.buffer).setBigUint64(
          8, BigInt(headerBytes.length), true);
        full.set(headerBytes, 16);
        var header = parseHeader(full);
        headerCache[path] = header;
        return header;
      });
    }

    function fetchDictionary(path, header, name) {
      var key = path + '\n' + name;
      if (dictCache[key]) return Promise.resolve(dictCache[key]);
      var e = tensorEntry(header, name);
      if (e.coding !== 'ans') fail(name + ' is not ans-coded');
      var d = e.dict;
      return Promise.all([
        fetchRange(path, d.offset, d.nbytes),
        fetchRange(path, d.counts_offset, d.entries * 8)
      ]).then(function (parts) {
        var dict = {
          states: unpackStates(parts[0], d.entries, e.rule.state_bits),
          counts: countsFromBytes(parts[1], d.entries)
        };
        dict.model = d.entries > 1 ? buildModel(dict.counts) : null;
        dictCache[key] = dict;
        return dict;
      });
    }

    /*
     * Decode up to maxStates states from one chunk (default: whole
     * chunk). ANS chunks are fetched whole (see file header); direct
     * chunks fetch only the packed bytes needed. Returns
     * {states, ids, empty, chunkBytesFetched, truncated}.
     * empty is only meaningful when the whole chunk was decoded.
     */
    function decodeChunk(path, header, name, chunkIndex, maxStates) {
      var e = tensorEntry(header, name);
      var c = e.chunks[chunkIndex];
      if (!c) fail(name + ' has no chunk ' + chunkIndex);
      var want = Math.min(c.states,
        maxStates == null ? c.states : Math.max(0, Math.floor(maxStates)));
      if (e.coding === 'direct') {
        var nbytes = packedLength(want, e.rule.state_bits);
        return fetchRange(path, c.offset, nbytes).then(function (bytes) {
          return {
            states: unpackStates(bytes, want, e.rule.state_bits),
            ids: null, empty: null,
            chunkBytesFetched: nbytes, truncated: want < c.states
          };
        });
      }
      return fetchDictionary(path, header, name).then(function (dict) {
        if (dict.states.length === 1) {
          return {
            states: new Float64Array(want).fill(dict.states[0]),
            ids: new Uint32Array(want), empty: true,
            chunkBytesFetched: 0, truncated: want < c.states
          };
        }
        return fetchRange(path, c.offset, c.words * 4).then(function (bytes) {
          var decoded = decodeAnsWords(wordsFromBytes(bytes), dict.model, want);
          var states = new Float64Array(want);
          for (var i = 0; i < want; i++) states[i] = dict.states[decoded.ids[i]];
          return {
            states: states, ids: decoded.ids,
            empty: want === c.states ? decoded.empty : null,
            chunkBytesFetched: c.words * 4, truncated: want < c.states
          };
        });
      });
    }

    function tensorNamesInOrder(header) {
      if (Array.isArray(header.groups)) {
        var names = [];
        header.groups.forEach(function (g) {
          (g.tensors || []).forEach(function (n) { names.push(n); });
        });
        if (names.length) return names;
      }
      return Object.keys(header.tensors);
    }

    function chunkByteCost(entry, chunkIndex) {
      var c = entry.chunks[chunkIndex || 0];
      if (!c) return 0;
      var cost = entry.coding === 'ans' ? c.words * 4 : c.nbytes;
      if (entry.coding === 'ans' && entry.dict) {
        cost += entry.dict.nbytes + entry.dict.entries * 8;
      }
      return cost;
    }

    /*
     * Plan a lookup from a grammar allocation result
     * (autumn-grammar-reference allocate(): {characters:[{tool,shell}]}),
     * or any {tools:[{tool,shell}]} / [{tool,shell}] shape. Picks, for
     * each distinct (tool, shell) in first-appearance order, up to
     * perGroup tensors from the shard header in group order.
     * Pure/sync: no fetching. Returns [{tensor, tool, shell, frp,
     * coding, states, chunkBytes}] capped at maxTensors (default 4).
     */
    function planLookup(allocation, header, opts) {
      opts = opts || {};
      var perGroup = opts.perGroup || 1;
      var maxTensors = opts.maxTensors == null ? 4 : opts.maxTensors;
      var wanted = [];
      var seen = {};
      function note(tool, shell) {
        var letter = toolLetter(tool);
        if (!letter) return;
        var key = letter + '/' + (shell || '');
        if (seen[key]) return;
        seen[key] = true;
        wanted.push({ tool: letter, shell: shell || null });
      }
      var items = [];
      if (Array.isArray(allocation)) items = allocation;
      else if (allocation && Array.isArray(allocation.characters)) {
        items = allocation.characters;
      } else if (allocation && Array.isArray(allocation.tools)) {
        items = allocation.tools;
      } else if (allocation && Array.isArray(allocation.tokens)) {
        items = allocation.tokens;
      }
      items.forEach(function (it) {
        if (it) note(it.tool || it.seedTool, it.shell);
      });
      if (!wanted.length) {
        // No allocation signal: fall back to the first tensors in
        // group order (foundation first), still bounded.
        wanted = [{ tool: null, shell: null }];
      }
      var names = tensorNamesInOrder(header);
      var plan = [];
      var used = {};
      wanted.forEach(function (w) {
        var taken = 0;
        for (var i = 0; i < names.length && taken < perGroup &&
             plan.length < maxTensors; i++) {
          var name = names[i];
          if (used[name]) continue;
          var e = header.tensors[name];
          if (w.tool && e.tool !== w.tool) continue;
          if (w.shell && e.shell !== w.shell) continue;
          used[name] = true;
          taken++;
          plan.push({
            tensor: name, tool: e.tool, shell: e.shell, frp: e.frp,
            role: e.role, coding: e.coding, sourceDtype: e.source_dtype,
            states: e.states, chunks: e.chunks.length,
            chunkBytes: chunkByteCost(e, 0)
          });
        }
      });
      return plan;
    }

    /*
     * converse(allocation, {shardPath, maxTensors, perGroup,
     * maxStatesPerTensor, header}) -> Promise of decoded index entries:
     * for each planned tensor, the first chunk decoded up to
     * maxStatesPerTensor states (default 1024), as
     * {tensor, tool, shell, frp, coding, totalStates, statesDecoded,
     *  chunkBytesFetched, empty, sample:[{state, text, sign, mag,
     *  value}], illegalCount}.
     * This is a lookup/inspection path, not inference: it surfaces the
     * actual Ergo states an allocation points at, bounded in bytes.
     */
    function converse(allocation, opts) {
      opts = opts || {};
      var shardPath = opts.shardPath;
      if (!shardPath) fail('converse needs opts.shardPath');
      var maxStates = opts.maxStatesPerTensor == null
        ? 1024 : opts.maxStatesPerTensor;
      var headerPromise = opts.header
        ? Promise.resolve(opts.header) : fetchShardHeader(shardPath);
      return headerPromise.then(function (header) {
        var plan = planLookup(allocation, header, opts);
        var entries = [];
        var chain = Promise.resolve();
        plan.forEach(function (p) {
          chain = chain.then(function () {
            return decodeChunk(shardPath, header, p.tensor, 0, maxStates)
              .then(function (chunk) {
                var entry = header.tensors[p.tensor];
                var converted = statesToValues(chunk.states, entry);
                var sample = [];
                var sampleCount = Math.min(chunk.states.length,
                  opts.sampleStates == null ? 16 : opts.sampleStates);
                for (var i = 0; i < sampleCount; i++) {
                  var d = decodeState(chunk.states[i], entry.rule, entry.tool);
                  sample.push({
                    state: chunk.states[i], text: d.text,
                    sign: d.sign, mag: d.mag,
                    value: converted.values[i]
                  });
                }
                entries.push({
                  tensor: p.tensor, tool: p.tool, shell: p.shell,
                  frp: p.frp, role: p.role, coding: p.coding,
                  sourceDtype: p.sourceDtype,
                  totalStates: entry.states,
                  statesDecoded: chunk.states.length,
                  chunkBytesFetched: chunk.chunkBytesFetched,
                  truncated: chunk.truncated,
                  empty: chunk.empty,
                  illegalCount: converted.illegalCount,
                  blockScale: entry.block_scale || null,
                  sample: sample
                });
              });
          });
        });
        return chain.then(function () {
          return {
            ok: true, shardPath: shardPath, plan: plan, entries: entries,
            bytesFetched: bytesFetched,
            note: 'Decoded index entries only (lookup, not inference). ' +
              'ANS chunks are fetched whole; see chunkBytesFetched.'
          };
        });
      });
    }

    return {
      baseUrl: baseUrl,
      fetchRange: fetchRange,
      fetchIndex: fetchIndex,
      fetchShardHeader: fetchShardHeader,
      fetchDictionary: fetchDictionary,
      decodeChunk: decodeChunk,
      planLookup: planLookup,
      converse: converse,
      tensorNamesInOrder: tensorNamesInOrder,
      bytesFetched: function () { return bytesFetched; }
    };
  }

  function toolLetter(tool) {
    if (!tool) return null;
    var t = String(tool);
    if (t.length === 1 && TOOLS.indexOf(t.toLowerCase()) >= 0) {
      return t.toLowerCase();
    }
    var names = Object.keys(TOOL_NAMES);
    for (var i = 0; i < names.length; i++) {
      if (TOOL_NAMES[names[i]].toLowerCase() === t.toLowerCase()) {
        return names[i];
      }
    }
    return null;
  }

  var api = {
    MAGIC: MAGIC,
    TOOLS: TOOLS,
    TOOL_NAMES: TOOL_NAMES,
    PRECISION: PRECISION,
    TOTAL_FREQ: TOTAL_FREQ,
    headerLength: headerLength,
    parseHeader: parseHeader,
    packedLength: packedLength,
    unpackStates: unpackStates,
    packStates: packStates,
    decodeState: decodeState,
    encodeState: encodeState,
    stateText: stateText,
    valueFromSignMag: valueFromSignMag,
    sourceBytes: sourceBytes,
    buildModel: buildModel,
    decodeAnsWords: decodeAnsWords,
    encodeAnsWords: encodeAnsWords,
    wordsFromBytes: wordsFromBytes,
    countsFromBytes: countsFromBytes,
    dictionaryFromBytes: dictionaryFromBytes,
    decodeChunkFromBytes: decodeChunkFromBytes,
    decodeTensorFromBytes: decodeTensorFromBytes,
    statesToValues: statesToValues,
    createErgoClient: createErgoClient,
    toolLetter: toolLetter
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  if (global) {
    global.Shell64Decoder = api;
  }
})(typeof window !== 'undefined' ? window :
   (typeof globalThis !== 'undefined' ? globalThis : this));
