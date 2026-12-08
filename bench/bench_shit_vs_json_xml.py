#!/usr/bin/env python3
"""
Benchmark: Inline SHIT v6.9 vs. JSON and XML (wire bytes, raw newlines, throughput).
Copyright (c) 2026 r21d. Licensed under the Apache License, Version 2.0.
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import time
import xml.etree.ElementTree as ET

REPO_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
sys.path.insert(0, os.path.join(REPO_ROOT, "codecs", "python"))
import shit_codec  # noqa: E402


def build_dataset(rows: int) -> list[dict]:
    return [
        {
            "id": i + 1,
            "service": f"edge-node-{i % 8}",
            "region": ["eu-north", "us-east", "ap-south"][i % 3],
            "ok": (i % 7) != 0,
            "latencyMs": round(1.25 + (i % 19) * 0.37, 2),
            "note": f"worker {i} ready",
        }
        for i in range(rows)
    ]


def build_xml(items: list[dict]) -> str:
    root = ET.Element("records")
    for r in items:
        rec = ET.SubElement(root, "record")
        for k, v in r.items():
            ch = ET.SubElement(rec, k)
            ch.text = ("true" if v else "false") if isinstance(v, bool) else str(v)
    return ET.tostring(root, encoding="unicode")


def pretty_xml(xml_min: str) -> str:
    root = ET.fromstring(xml_min)
    ET.indent(root, space="  ")
    return ET.tostring(root, encoding="unicode")


def bench_op(fn, iters: int) -> float:
    t0 = time.perf_counter()
    for _ in range(iters):
        fn()
    dt = time.perf_counter() - t0
    return iters / dt if dt > 0 else 0.0


def main() -> int:
    ap = argparse.ArgumentParser(description="Benchmark SHIT v6.9 vs JSON and XML")
    ap.add_argument("--rows", type=int, default=50)
    ap.add_argument("--iters", type=int, default=200)
    ap.add_argument("--tokenizer", default="cl100k_base")
    args = ap.parse_args()

    tok_enc = None
    tok_label = "n/a (install tiktoken)"
    try:
        import tiktoken  # type: ignore
        tok_enc = tiktoken.get_encoding(args.tokenizer)
        tok_label = f"tiktoken:{args.tokenizer}"
    except Exception:
        pass

    data = build_dataset(args.rows)
    j_min = json.dumps(data, separators=(",", ":"), ensure_ascii=False)
    j_pre = json.dumps(data, indent=2, ensure_ascii=False)
    x_min = build_xml(data)
    x_pre = pretty_xml(x_min)
    s_json = shit_codec.encode_json(data)
    cols = ["id", "service", "region", "ok", "latencyMs", "note"]
    t_rows = [[str(r[c]) for c in cols] for r in data]
    s_tab = shit_codec.encode_tab(cols, t_rows)

    assert shit_codec.decode_json(s_json) == data
    assert shit_codec.decode_tab(s_tab)[1] == t_rows

    cases = [
        ("SHIT (tab inline)", s_tab, lambda: shit_codec.encode_tab(cols, t_rows), lambda: shit_codec.decode_tab(s_tab)),
        ("SHIT (json inline)", s_json, lambda: shit_codec.encode_json(data), lambda: shit_codec.decode_json(s_json)),
        ("JSON (minified)", j_min, lambda: json.dumps(data, separators=(",", ":"), ensure_ascii=False), lambda: json.loads(j_min)),
        ("JSON (pretty)", j_pre, lambda: json.dumps(data, indent=2, ensure_ascii=False), lambda: json.loads(j_pre)),
        ("XML (minified)", x_min, lambda: build_xml(data), lambda: ET.fromstring(x_min)),
        ("XML (pretty)", x_pre, lambda: pretty_xml(x_min), lambda: ET.fromstring(x_pre)),
    ]

    print(f"rows={args.rows} iters={args.iters} tokenizer={tok_label}")
    print(f"{'Format':<20} | {'Wire Bytes':>10} | {'Raw LF':>6} | {'Tokens':>8} | {'Ser ops/s':>10} | {'Parse ops/s':>11}")
    print("-" * 78)
    for name, wire, ser_fn, parse_fn in cases:
        toks = f"{len(tok_enc.encode(wire)):,}" if tok_enc else "n/a"
        print(f"{name:<20} | {len(wire.encode('utf-8')):>10,} | {wire.count(chr(10)):>6} | {toks:>8} | {bench_op(ser_fn, args.iters):>10,.1f} | {bench_op(parse_fn, args.iters):>11,.1f}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
