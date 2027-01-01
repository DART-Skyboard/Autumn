#!/usr/bin/env python3
"""Generate sample.s64c + expected.json for tests/test-shell64-decoder.js.

Provenance: this is an independent fixture generator written from
tools/transmute SPEC.md section 12 (DART-Skyboard/shell64). The rANS
streams are produced by the real `constriction` library
(stream.stack.AnsCoder + stream.model.Categorical(counts/sum,
perfect=False), encode_reverse) -- the same coder the production
converter uses -- so the JS decoder is checked against ground truth,
not against itself.

Requires: pip install constriction numpy
Run:      python3 generate_fixture.py
"""
import hashlib, json, math, os, struct
import numpy as np
import constriction

HERE = os.path.dirname(os.path.abspath(__file__))
TOOLS = "mpehskr"
MAGIC = b"S64RVC\x00\x01"
RESERVE = 1 << 16          # production uses 4 MiB; decoder must not care
ANS_CHUNK = 30_000         # production uses 2**24; smaller = multi-chunk test
ALIGN = 64

def angle_bits(prec):
    return math.ceil(math.log2(2 * 45 * 10 ** prec + 1))

def make_rule(kind, mag_min, mag_max, tool):
    if kind == "mxfp4_e2m1": base, top = 1, 7
    elif kind == "e8m0": base, top = 1, 256
    else: base, top = (int(mag_min), int(mag_max)) if mag_max > 0 else (1, 1)
    span = top - base + 1
    limit = 45 * 10 ** 6
    tools = [tool]
    if span <= limit:
        prec = next(p for p in range(1, 7) if span <= 45 * 10 ** p)
        step, bands = (45 * 10 ** prec) // span, 1
    else:
        bands = -(-span // limit)
        need = -(-bands // 4)
        i = TOOLS.index(tool)
        tools = [TOOLS[(i + j) % 7] for j in range(need)]
        prec, step = 6, 1
    ab = angle_bits(prec)
    return {"base": base, "top": top, "step": step, "prec": prec,
            "bands": bands, "tools": tools, "angle_bits": ab,
            "state_bits": 6 + ab}

def encode_states(tool_code, rule, sign, mag):
    lim = 45 * 10 ** rule["prec"]
    nz = mag != 0
    neg = sign.astype(bool)
    ab = rule["angle_bits"]
    if rule["bands"] == 1:
        units = np.where(nz, (mag.astype(np.int64) - rule["base"] + 1) * rule["step"], 0)
        kind = np.where(nz, np.where(neg, 1, 2), np.where(neg, 3, 0)).astype(np.uint64)
        field = np.zeros(mag.shape, np.uint64)
        tool = np.full(mag.shape, tool_code, np.uint64)
    else:
        r = np.where(nz, rule["top"] - mag.astype(np.int64), 0)
        band = r // lim
        units = np.where(nz, lim - r % lim, 0)
        kb = band % 4
        kind = np.where(nz, np.where(kb & 1, 3, np.where(neg, 1, 2)),
                        np.where(neg, 3, 0)).astype(np.uint64)
        field = np.where(nz, kb >> 1, 0).astype(np.uint64)
        tcodes = np.array([TOOLS.index(t) for t in rule["tools"]], np.uint64)
        tool = np.where(nz, tcodes[band // 4], tcodes[0]).astype(np.uint64)
    ang = (lim + np.where(nz & neg, -units, units)).astype(np.uint64)
    return (tool << np.uint64(ab + 3)) | (field << np.uint64(ab + 2)) | \
           (kind << np.uint64(ab)) | ang

def pack(states, bits):
    n = states.size
    padn = (-n) % 8
    st = np.concatenate([states, np.zeros(padn, np.uint64)]) if padn else states
    if bits == 16:
        return st.astype(np.uint16).view(np.uint8)[: (n * bits + 7) // 8].tobytes()
    out = np.zeros(st.size * bits // 8 + 8, np.uint8)
    o = np.arange(st.size, dtype=np.uint64) * np.uint64(bits)
    byte = (o >> np.uint64(3)).astype(np.int64)
    w = st << (o & np.uint64(7))
    span = (bits + 14) // 8
    for par in (0, 1):
        b, ww = byte[par::2], w[par::2]
        for k in range(span):
            out[b + k] |= ((ww >> np.uint64(8 * k)) & np.uint64(0xFF)).astype(np.uint8)
    return out[: (n * bits + 7) // 8].tobytes()

def split_sign_mag(kind, raw):
    if kind == "bf16":
        x = raw.view(np.uint16); return (x >> 15).astype(np.uint8), (x & 0x7FFF).astype(np.uint64)
    if kind == "f32":
        x = raw.view(np.uint32); return (x >> 31).astype(np.uint8), (x & 0x7FFFFFFF).astype(np.uint64)
    if kind == "e8m0":
        return np.zeros(raw.size, np.uint8), raw.astype(np.uint64) + 1
    if kind == "mxfp4_e2m1":
        n = np.empty(raw.size * 2, np.uint8)
        n[0::2] = raw & 15; n[1::2] = raw >> 4
        return (n >> 3).astype(np.uint8), (n & 7).astype(np.uint64)
    raise ValueError(kind)

def ans_model(counts):
    p = np.asarray(counts, np.float64)
    p = p / p.sum()
    return constriction.stream.model.Categorical(p, perfect=False)

def main():
    rng = np.random.default_rng(20270101)
    # (name, dtype, tool, shell, frp, role, raw source bytes)
    bf = np.concatenate([(rng.standard_normal(20_009).astype(np.float32).view(np.uint32) >> 16).astype(np.uint16),
                         rng.integers(0, 65536, 60_000, dtype=np.uint16)])
    bf = np.concatenate([bf, [0x0000, 0x8000, 0x7F80, 0xFF80, 0x7FC0, 0x0001]]).astype(np.uint16)
    nib = rng.choice(16, 100_003, p=np.r_[np.full(8, 0.1), np.full(8, 0.025)]).astype(np.uint8)
    nib[:16] = np.arange(16, dtype=np.uint8)
    if nib.size % 2: nib = np.append(nib, 0)
    fp4 = (nib[0::2] | (nib[1::2] << 4)).astype(np.uint8)
    e8 = rng.integers(115, 140, 40_001, dtype=np.uint8); e8[0] = 255; e8[1] = 0
    wv = (2.0 ** rng.uniform(-17, 20, 30_000)).astype(np.float32) * \
         np.where(rng.random(30_000) < 0.5, -1, 1).astype(np.float32)
    wv = np.concatenate([wv, [0.0, -0.0]]).astype(np.float32)
    nv = (1.0 + 0.01 * rng.standard_normal(5_000)).astype(np.float32)
    tensors = [
        ("layers.1.ffn_norm.weight", "f32", "m", "GEO", "Foundation", "norm",
         nv.view(np.uint8), "direct"),
        ("layers.1.attention.wo.weight", "bf16", "p", "GEO", "Performance", "attention",
         bf.view(np.uint8), "ans"),
        ("tok_embeddings.weight", "f32", "e", "GEO", "Foundation", "embedding",
         wv.view(np.uint8), "direct"),
        ("layers.1.feed_forward.up_proj", "mxfp4_e2m1", "h", "GEO", "Foundation",
         "routed_expert", fp4, "ans"),
        ("layers.30.feed_forward.down_proj", "mxfp4_e2m1", "h", "MAR", "Performance",
         "routed_expert", np.zeros(4096, np.uint8), "ans"),
        ("layers.1.feed_forward.up_proj_scale", "e8m0", "k", "GEO", "Reflex",
         "mxfp4_block_scale", e8, "ans"),
    ]
    body = bytearray()
    index, groups, expected = {}, [], {}
    def align():
        while (RESERVE + len(body)) % ALIGN:
            body.append(0)
        return RESERVE + len(body)
    for name, kind, tool, shell, frp, role, raw, coding in tensors:
        sign, mag = split_sign_mag(kind, np.asarray(raw))
        n = sign.size
        nz = mag[mag != 0]
        rule = make_rule(kind, int(nz.min()) if nz.size else 0,
                         int(nz.max()) if nz.size else 0, tool)
        states = encode_states(TOOLS.index(tool), rule, sign, mag)
        lab = f"{tool}/{shell}/{frp}"
        if not groups or groups[-1]["group"] != lab:
            groups.append({"group": lab, "tensors": []})
        groups[-1]["tensors"].append(name)
        e = {"shape": [int(n)], "source_dtype": kind, "states": int(n),
             "role": role, "tool": tool, "shell": shell, "frp": frp,
             "group": lab, "coding": coding, "rule": rule}
        if kind == "mxfp4_e2m1":
            e["block_scale"] = {"tensor": name + "_scale", "block": 32,
                                "order": "element 2i = low nibble"}
        if coding == "ans":
            dstates, inverse, counts = np.unique(
                states, return_inverse=True, return_counts=True)
            dbytes = pack(dstates, rule["state_bits"])
            pos = align(); body += dbytes
            cpos = align(); body += counts.astype("<u8").tobytes()
            chunks = []
            model = ans_model(counts) if counts.size > 1 else None
            for s0 in range(0, n, ANS_CHUNK):
                ids = inverse[s0:s0 + ANS_CHUNK]
                if model is None:
                    words = np.zeros(0, np.uint32)
                else:
                    enc = constriction.stream.stack.AnsCoder()
                    enc.encode_reverse(ids.astype(np.int32), model)
                    words = enc.get_compressed().astype(np.uint32)
                off = align() if not chunks else RESERVE + len(body)
                chunks.append({"states": int(ids.size), "offset": int(off),
                               "words": int(words.size)})
                body += words.astype("<u4").tobytes()
            e.update({"dict": {"entries": int(dstates.size), "offset": int(pos),
                               "nbytes": len(dbytes), "counts_offset": int(cpos)},
                      "chunk_states": ANS_CHUNK, "chunks": chunks,
                      "offset": int(pos), "nbytes": int(RESERVE + len(body) - pos)})
            expected_entries = int(dstates.size)
        else:
            chunks = []
            for s0 in range(0, n, ANS_CHUNK):
                part = states[s0:s0 + ANS_CHUNK]
                packed = pack(part, rule["state_bits"])
                off = align()
                chunks.append({"states": int(part.size), "offset": int(off),
                               "nbytes": len(packed)})
                body += packed
            e.update({"chunks": chunks, "offset": chunks[0]["offset"],
                      "nbytes": int(RESERVE + len(body) - chunks[0]["offset"])})
            expected_entries = None
        kinds = ((states >> np.uint64(rule["angle_bits"])) & np.uint64(3)).astype(int)
        kc = np.bincount(kinds, minlength=4)
        e["kind_counts"] = dict(zip(["d", "d-", "d+", "db"], [int(x) for x in kc]))
        e["verified_exact"] = True
        index[name] = e
        expected[name] = {
            "source_dtype": kind, "coding": coding, "states": int(n),
            "dict_entries": expected_entries,
            "source_sha256": hashlib.sha256(bytes(raw)).hexdigest(),
            "states_sha256": hashlib.sha256(
                states.astype("<u8").tobytes()).hexdigest(),
            "first_states": [int(x) for x in states[:8]],
        }
    header = {"format": "shell64-rvs-condensed", "version": 1,
              "profile": "exact", "source": "fixture.safetensors",
              "spec": "tools/transmute/SPEC.md section 12",
              "body_offset": RESERVE, "file_size": RESERVE + len(body),
              "ans": {"library": "constriction",
                      "coder": "stream.stack.AnsCoder (rANS, 32-bit words, encode_reverse)",
                      "model": "stream.model.Categorical(counts / sum(counts), perfect=False)",
                      "chunk_states": ANS_CHUNK},
              "groups": groups,
              "order": "tool (m p e h s k r) -> shell (GEO MAR AERO) -> FRP (Foundation Reflex Performance) -> stream order",
              "tensors": index}
    js = json.dumps(header, separators=(",", ":")).encode()
    assert 16 + len(js) <= RESERVE, len(js)
    blob = MAGIC + struct.pack("<Q", len(js)) + js + \
        b" " * (RESERVE - 16 - len(js)) + bytes(body)
    with open(os.path.join(HERE, "sample.s64c"), "wb") as f:
        f.write(blob)
    with open(os.path.join(HERE, "expected.json"), "w") as f:
        json.dump({"file_size": len(blob), "tensors": expected}, f, indent=1)
    print("wrote sample.s64c", len(blob), "bytes; header", len(js))
    for name, ex in expected.items():
        print(" ", name, ex["coding"], ex["states"], "states, dict",
              ex["dict_entries"])

if __name__ == "__main__":
    main()
