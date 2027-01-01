/*
 * shell64-native.js — Native Shell64 (Ash Tree) chunk format + assembler.
 *
 * Plain classic script, no dependencies. Works in the browser
 * (window.Shell64Native) and in Node (module.exports).
 *
 * Shell64 index = variables / degrees Tool Radian states. There are no
 * weight decimals: every state is { tool, field, kind, angle } where
 * angle is in degrees, -45..45, plus the key/value it carries.
 *
 * Chunk:
 *   { id, kind: 'grammar'|'lexicon'|'rule'|'state',
 *     entries: [ { key, tool: 'm'|'p'|'e'|'h'|'s'|'k'|'r',
 *                  field: boolean,
 *                  kind: 'd-'|'d+'|'db'|'d',
 *                  angle: degrees -45..45, value } ] }
 *
 * Manifest:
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
  var TOOL_NAMES = {
    m: 'Maze', p: 'Puzzle', e: 'Envelope', h: 'Hammer',
    s: 'Stick', k: 'Knife', r: 'Scissors'
  };
  var ENTRY_KINDS = ['d-', 'd+', 'db', 'd'];
  var CHUNK_KINDS = ['grammar', 'lexicon', 'rule', 'state'];
  var ANGLE_MIN = -45;
  var ANGLE_MAX = 45;
  var MANIFEST_FORMAT = 'shell64-native';
  var INDEX_FORMAT = 'shell64-index';
  var VERSION = 1;

  function isPlainObject(v) {
    return v !== null && typeof v === 'object' && !Array.isArray(v);
  }

  /* ---------------- canonical JSON + FNV-1a ---------------- */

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
    // undefined / function / symbol: not representable; treat as null.
    return 'null';
  }

  // UTF-8 encode without depending on TextEncoder (older browsers / Node).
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
          bytes.push(0xef, 0xbf, 0xbd); // replacement character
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

  // FNV-1a 32-bit over the UTF-8 bytes of `str`, as 8 lowercase hex digits.
  function fnv1a(str) {
    var bytes = utf8Bytes(String(str));
    var hash = 0x811c9dc5;
    for (var i = 0; i < bytes.length; i++) {
      hash ^= bytes[i];
      // hash *= 16777619, kept in 32-bit unsigned arithmetic.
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

  /* ---------------- validation ---------------- */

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
    if (typeof entry.angle !== 'number' || !isFinite(entry.angle) ||
        entry.angle < ANGLE_MIN || entry.angle > ANGLE_MAX) {
      errors.push(at + ': angle must be a number in degrees between ' +
        ANGLE_MIN + ' and ' + ANGLE_MAX +
        ' (got ' + JSON.stringify(entry.angle) + ')');
    }
    if (!('value' in entry)) {
      errors.push(at + ': value is required (use null for none)');
    }
    return { ok: errors.length === 0, errors: errors };
  }

  // Returns { ok, errors: [string] }. Never throws.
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
    if (!Array.isArray(chunk.entries)) {
      errors.push(at + ': entries must be an array');
    } else {
      for (var i = 0; i < chunk.entries.length; i++) {
        var r = validateEntry(chunk.entries[i], at + ' entries[' + i + ']');
        for (var j = 0; j < r.errors.length; j++) errors.push(r.errors[j]);
      }
    }
    return { ok: errors.length === 0, errors: errors };
  }

  // Returns { ok, errors: [string] }. Never throws.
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

  /* ---------------- build / assemble / split ---------------- */

  // Build a manifest for an ordered array of chunks. Throws on invalid chunks.
  // opts: { created } — defaults to now (ISO string).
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

  // Accepts chunksById as an object map or an array of chunks.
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
   * Throws an Error describing the first problem found.
   */
  function assemble(manifest, chunksById) {
    assertValid(validateManifest(manifest), 'manifest');
    var byId = normalizeChunksById(chunksById);
    var metaById = {};
    manifest.chunks.forEach(function (m) { metaById[m.id] = m; });

    // Assembly order must agree with each chunk's declared order.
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
        // Copy so later mutation of a chunk cannot corrupt the index.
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
   * idPrefix (default 'chunk-'), created }.
   * splitIndex(assemble(manifest, chunks), n) then assemble(...) round-trips
   * the states exactly (chunk ids/kinds may differ unless opts match).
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
        entries: slice.map(function (e) { return JSON.parse(canonicalJSON(e)); })
      });
    }
    if (chunks.length === 0) {
      chunks.push({ id: prefix + '0001', kind: kind, entries: [] });
    }
    return { chunks: chunks, manifest: buildManifest(chunks, opts) };
  }

  var api = {
    TOOLS: TOOLS.slice(),
    TOOL_NAMES: TOOL_NAMES,
    ENTRY_KINDS: ENTRY_KINDS.slice(),
    CHUNK_KINDS: CHUNK_KINDS.slice(),
    ANGLE_MIN: ANGLE_MIN,
    ANGLE_MAX: ANGLE_MAX,
    MANIFEST_FORMAT: MANIFEST_FORMAT,
    INDEX_FORMAT: INDEX_FORMAT,
    VERSION: VERSION,
    canonicalJSON: canonicalJSON,
    fnv1a: fnv1a,
    entriesChecksum: entriesChecksum,
    entriesBytes: entriesBytes,
    chunkChecksum: chunkChecksum,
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
