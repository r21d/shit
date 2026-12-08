#!/usr/bin/env python3
# Copyright (c) 2026 r21d. Licensed under the Apache License, Version 2.0.
"""Stream N tabular rows: SHIT (row delim U+00A4 and 0x1E) vs JSONL vs CSV.
Reports wire bytes, peak RSS (isolated subprocess per format), write+read rows/sec.
Usage: python3 bench/bench_huge_sheet.py [--rows 100000]"""
import argparse, csv, json, os, resource, subprocess, sys, tempfile, time
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "codecs", "python"))
import shit_codec as sc

COLS = ["id", "name", "score", "note"]
def make_row(i):
    return [str(i), "user %d" % i, "%d.%02d" % (i % 100, i % 97), "ok # 100%% !" if i % 7 == 0 else "plain"]

def run_one(fmt, n, path):
    t0 = time.perf_counter()
    if fmt in ("shit_cur", "shit_rs"):
        d = "\u00a4" if fmt == "shit_cur" else "\x1e"
        with open(path, "w", encoding="utf-8", newline="", buffering=65536) as f:
            f.write("$shit#ver#!6.9" + d + "$shit#codec#tab#!6.9" + d + "#".join(COLS) + d)
            for i in range(n): f.write("#".join(sc.escape_cell(c) for c in make_row(i)) + d)
        t1 = time.perf_counter(); cnt = 0
        with open(path, "rb") as f:
            for row in sc.iter_rows(f):
                if row.startswith("$shit#"): continue
                cells = [sc.unescape_cell(c, strict=False) for c in row.split("#")]
                cnt += 1
        cnt -= 1  # header row
    elif fmt == "jsonl":
        with open(path, "w", encoding="utf-8", newline="", buffering=65536) as f:
            for i in range(n): f.write(json.dumps(dict(zip(COLS, make_row(i))), ensure_ascii=False) + "\n")
        t1 = time.perf_counter(); cnt = 0
        with open(path, "r", encoding="utf-8") as f:
            for line in f: json.loads(line); cnt += 1
    else:
        with open(path, "w", encoding="utf-8", newline="", buffering=65536) as f:
            w = csv.writer(f); w.writerow(COLS)
            for i in range(n): w.writerow(make_row(i))
        t1 = time.perf_counter(); cnt = 0
        with open(path, "r", encoding="utf-8", newline="") as f:
            r = csv.reader(f); next(r)
            for _ in r: cnt += 1
    t2 = time.perf_counter()
    assert cnt == n, (fmt, cnt, n)
    rss = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss  # KiB on Linux
    return {"fmt": fmt, "bytes": os.path.getsize(path), "rss_kib": rss,
            "write_rps": int(n / (t1 - t0)), "read_rps": int(n / (t2 - t1))}

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--rows", type=int, default=100000)
    ap.add_argument("--one", default=None)
    ap.add_argument("--path", default=None)
    a = ap.parse_args()
    if a.one:
        print(json.dumps(run_one(a.one, a.rows, a.path))); return
    print("%-9s %12s %10s %12s %12s" % ("format", "wire_bytes", "rss_MiB", "write_rows/s", "read_rows/s"))
    with tempfile.TemporaryDirectory() as td:
        for fmt in ("shit_cur", "shit_rs", "jsonl", "csv"):
            out = subprocess.run([sys.executable, __file__, "--one", fmt, "--rows", str(a.rows), "--path", os.path.join(td, fmt)],
                                 capture_output=True, text=True, check=True).stdout
            r = json.loads(out)
            print("%-9s %12d %10.1f %12d %12d" % (r["fmt"], r["bytes"], r["rss_kib"] / 1024, r["write_rps"], r["read_rps"]))

if __name__ == "__main__":
    main()
