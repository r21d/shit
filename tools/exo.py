#!/usr/bin/env python3
"""EXO: rigid verification shell around the SHIT repo.
Copyright (c) 2026 r21d. Licensed under the Apache License, Version 2.0.
Usage: python3 tools/exo.py   (exit 0 = all gates pass)"""
import json, os, re, shutil, subprocess, sys
R = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(R, "codecs", "python"))
fails, notes = [], []
def gate(name, ok, msg=""):
    print(("ok  " if ok else "FAIL"), name, msg)
    if not ok: fails.append(name)
def files(*exts):
    for d, ds, fs in os.walk(R):
        ds[:] = [x for x in ds if x not in (".git", "bin", "obj", "node_modules")]
        for f in fs:
            if f.endswith(exts): yield os.path.join(d, f)

# 1 bootstrap exactness
b = open(os.path.join(R, "BOOTSTRAP.shit"), "rb").read()
gate("bootstrap", len(b) == 409 and b"\r" not in b and b"\n" not in b and not b.startswith(b"\xef\xbb\xbf"), f"{len(b)}B")
# 2 no markdown docs
bad = [f for f in files(".txt") if any(l.startswith("#") for l in open(f, encoding="utf-8").read().splitlines()[:1])]
gate("no-markdown-docs", not bad, str(bad))
mds = [os.path.relpath(f, R) for f in files(".md") if os.path.basename(f) not in ("AGENTS.md", "GEMINI.md", "CLAUDE.md") and ".agents" not in f]
gate("no-md-files", not mds, str(mds))
# 3 attribution
src = [f for f in files(".py", ".cs", ".lua", ".ts", ".psm1", ".ps1") ]
miss = [os.path.relpath(f, R) for f in src if "r21d" not in open(f, encoding="utf-8", errors="replace").read(2000)]
gate("attribution", not miss, str(miss))
# 4 python vectors
import shit_codec as c
V = json.load(open(os.path.join(R, "conformance", "vectors.json"), encoding="utf-8"))
ok = True
for v in V.get("json", []):
    w = c.json_str_to_shit(v["json"], True)
    if w != v["expected_wire"]: ok = False; print("  mismatch", v["id"])
    elif json.loads(c.shit_to_json_str(w)) != json.loads(v["json"]): ok = False; print("  roundtrip", v["id"])
gate("py-json-vectors", ok)
# 5 other runtimes (best effort, skipped if absent)
def tool(n, cmd):
    if not shutil.which(cmd[0]): notes.append(f"skip {n}: {cmd[0]} missing"); return
    p = subprocess.run(cmd, cwd=R, capture_output=True, text=True)
    gate(n, p.returncode == 0, (p.stdout + p.stderr).strip()[-200:])
tool("lua-selftest", ["lua", "-e", "package.path='codecs/lua/?.lua;'..package.path; local m=require('shit_codec'); if m.self_test then assert(m.self_test()~=false) end"])
tool("pwsh-conformance", ["pwsh", "-NoProfile", "-File", "conformance/run_conformance.ps1"])
# 6 skeleton census (reported, not failing)
sk = [os.path.relpath(f, R) for f in src if "SKEL"+"ETON:" in open(f, encoding="utf-8", errors="replace").read()]
notes.append("skeletons: " + ", ".join(sk))
for n in notes: print("note", n)
sys.exit(1 if fails else 0)
