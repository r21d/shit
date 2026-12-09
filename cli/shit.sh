#!/bin/sh
# SHIT v6.9 CLI for Linux (x86_64 and aarch64). Copyright (c) 2026 r21d. Apache-2.0.
# POSIX sh. Prefers pwsh + ShitCodec.psm1. Falls back to python3 + shit_codec.py.
# Wire commands emit one inline line: zero raw CR, zero raw LF.
set -eu

here=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)

ps1="$here/shit.ps1"
psm=""
for c in "$here/ShitCodec.psm1" "$here/../codecs/pwsh/ShitCodec.psm1"; do
  if [ -f "$c" ]; then psm=$c; break; fi
done
if [ -z "$psm" ] && [ -n "${HOME:-}" ] && [ -f "$HOME/.local/share/shit-r21d/ShitCodec.psm1" ]; then
  psm="$HOME/.local/share/shit-r21d/ShitCodec.psm1"
fi

py_dir=""
for c in "$here/../codecs/python" "$here/codecs/python"; do
  if [ -f "$c/shit_codec.py" ]; then py_dir=$c; break; fi
done
if [ -z "$py_dir" ] && [ -n "${HOME:-}" ] && [ -f "$HOME/.local/share/shit-r21d/codecs/python/shit_codec.py" ]; then
  py_dir="$HOME/.local/share/shit-r21d/codecs/python"
fi

server_dir=""
for c in "$here/../server/go" "$here/server/go"; do
  if [ -f "$c/main.go" ]; then server_dir=$c; break; fi
done

if [ "$#" -eq 0 ]; then
  cmd=""
else
  cmd=$1
  shift
fi

case "$cmd" in
  ver|--version|-v)
    printf '%s\n' 'shit v6.9 (r21d) https://shit.r21d.com'
    exit 0
    ;;
  lua)
    lua_bin=""
    for n in luajit lua lua5.4 lua5.3; do
      if command -v "$n" >/dev/null 2>&1; then lua_bin=$(command -v "$n"); break; fi
    done
    if [ -z "$lua_bin" ]; then
      printf 'err#nolua#luajit\302\267or\302\267lua\302\267not\302\267on\302\267PATH\302\244'
      exit 127
    fi
    lua_dir=""
    for c in "$here/../codecs/lua" "$here/codecs/lua"; do
      if [ -f "$c/shit_codec.lua" ]; then lua_dir=$c; break; fi
    done
    if [ -z "$lua_dir" ]; then printf 'err#fail#shit_codec.lua\302\267not\302\267found\302\244'; exit 1; fi
    if [ "$#" -gt 0 ]; then payload=$*; else payload=$(cat); fi
    payload=$(printf '%s' "$payload" | tr -d '\r\n')
    case "$payload" in
      call#*) ;;
      \$#!*|\$shit#*) ;;
      *) payload="call#lua#lua.exec#@${#payload}!$payload" ;;
    esac
    case "$payload" in *$(printf '\302\244')|*"$(printf '\036')") ;; *) payload="$payload$(printf '\302\244')" ;; esac
    printf '%s' "$payload" | SHIT_LUA_DIR=$lua_dir "$lua_bin" -e 'package.path=os.getenv("SHIT_LUA_DIR").."/?.lua;"..package.path io.write(require("shit_codec").run_wire(io.read("*a")))'
    exit $?
    ;;
  server)
    go_bin=${SHIT_GO:-}
    if [ -z "$go_bin" ]; then
      go_bin=$(command -v go 2>/dev/null || true)
    fi
    if [ -z "$go_bin" ] || [ -z "$server_dir" ]; then
      printf '%s\n' 'shit: go toolchain or server/go not found' >&2
      exit 127
    fi
    cd "$server_dir"
    exec "$go_bin" run . "$@"
    ;;
esac

pwsh_bin=""
if [ -n "${SHIT_PWSH:-}" ] && [ -x "${SHIT_PWSH}" ]; then
  pwsh_bin=$SHIT_PWSH
elif [ -z "${SHIT_PWSH+x}" ]; then
  pwsh_bin=$(command -v pwsh 2>/dev/null || true)
fi

if [ -n "$pwsh_bin" ] && [ -f "$ps1" ] && [ -n "$psm" ]; then
  if [ -z "$cmd" ]; then
    exec "$pwsh_bin" -NoProfile -File "$ps1"
  fi
  exec "$pwsh_bin" -NoProfile -File "$ps1" "$cmd" "$@"
fi

if [ -z "$py_dir" ] || ! command -v python3 >/dev/null 2>&1; then
  printf '%s\n' 'shit: need pwsh + ShitCodec.psm1, or python3 + shit_codec.py' >&2
  exit 127
fi

export PYTHONPATH="$py_dir${PYTHONPATH:+:$PYTHONPATH}"
export SHIT_CMD="$cmd"
export SHIT_REPO_DIR="$here/.."
driver=$(cat << 'PY'
import os, sys, csv, shutil, subprocess
from io import StringIO
from shit_codec import (
    encode_frame, decode_frame, json_str_to_shit, shit_to_json_str,
    xml_to_shit, shit_to_xml, encode_tab, decode_tab,
    parse_stream, extract_sheet, sanitize_boundary, escape_cell, encode_opaque_cell,
)

VIS = "\u00b7"
RS = "\u00a4"
AL = "\x1e"

def emit(text):
    if not isinstance(text, str):
        text = str(text)
    raw = text.encode("utf-8").replace(b"\r", b"").replace(b"\n", b"")
    sys.stdout.buffer.write(raw)
    sys.stdout.buffer.flush()

def fail(msg, code=1):
    msg = msg.replace(" ", VIS).replace("\r", "").replace("\n", "")
    emit("err#fail#" + msg + RS)
    raise SystemExit(code)

def read_stream():
    return sys.stdin.buffer.read().decode("utf-8", "surrogateescape")

def read_spool():
    if not sys.stdin.isatty():
        return read_stream()
    lines = []
    while True:
        try:
            ln = input()
        except EOFError:
            break
        if ln == "" and lines:
            break
        lines.append(ln)
        flat = "".join(lines).replace("\r", "").replace("\n", "")
        if flat.endswith(RS + "!") or flat.endswith(AL + "!") or (
            flat.startswith("$#!" + RS) and len(flat) > 5 and (flat.endswith("$#!" + RS) or flat.endswith("$#!" + RS + "!"))
        ):
            break
    return "\n".join(lines)

def is_file(path):
    return bool(path) and path != "-" and os.path.isfile(path)

def body_from(args):
    if any(a == "-" for a in args):
        return read_stream()
    parts = []
    for a in args:
        if is_file(a):
            parts.append(open(a, "rb").read().decode("utf-8", "surrogateescape"))
        else:
            parts.append(a)
    if parts:
        return " ".join(parts)
    if not sys.stdin.isatty():
        return read_stream()
    return ""

def has_inline_wire(s):
    return bool(s) and (RS in s or AL in s or "$#!" in s or "$shit#" in s)

def find_lua():
    for name in ("luajit", "lua", "lua5.4", "lua5.3"):
        p = shutil.which(name)
        if p:
            return p
    return None

def run_lua_wire(wire):
    lb = find_lua()
    if not lb:
        raise RuntimeError("luajit or lua not on PATH")
    lua_dir = os.path.abspath(os.path.join(os.environ.get("SHIT_REPO_DIR", "."), "codecs", "lua")).replace("\\", "/")
    chunk = f'package.path="{lua_dir}/?.lua;"..package.path io.write(require("shit_codec").run_wire(io.read("*a")))'
    pr = subprocess.run([lb, "-e", chunk], input=wire.encode("utf-8"), stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    if pr.returncode != 0 and not pr.stdout:
        raise RuntimeError(pr.stderr.decode("utf-8", "replace"))
    return pr.stdout.decode("utf-8", "replace")

def run_eat(raw_text):
    clean = extract_sheet(raw_text) or raw_text.replace("\r", "").replace("\n", "")
    if not clean.strip():
        fail("empty payload", 2)
    sr = parse_stream(clean, strict=False)
    if sr.directives:
        d0 = sr.directives[0]
        if d0.root == "$#!" and d0.context:
            v0 = d0.context[0].lower()
            if v0 == "boot":
                emit(boot_wire()); return
            if v0 == "lua":
                has_batch = any(len(r.cells) >= 3 and r.cells[1].value.lower() in ("lua", "local", ".", "self", "host", "sh", "bash") or r.cells[1].value.lower().startswith("lua:") for r in sr.rows)
                if not has_batch:
                    emit(run_lua_wire(clean)); return
    out = ["$shit#codec#tab#!6.9" + RS, "id#target#rc#out" + RS]
    for r in sr.rows:
        if len(r.cells) < 3:
            continue
        rid = r.cells[0].value
        tgt = r.cells[1].value.lower()
        code = r.cells[2].value
        if rid == "id" and tgt == "target" and code == "rc":
            continue
        rc, res_txt = 0, ""
        try:
            if tgt in ("local", ".", "self", "host", "sh", "bash"):
                pr = subprocess.run(["sh", "-c", code], stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
                rc = pr.returncode
                res_txt = pr.stdout.decode("utf-8", "replace").strip()
            elif tgt == "lua" or tgt.startswith("lua:"):
                chunk = code
                if tgt.startswith("lua:") and len(tgt) > 4:
                    fn = tgt[4:]
                    if fn not in code:
                        aq = code.replace("\\", "\\\\").replace('"', '\\"').replace("\r", "").replace("\n", "\\n")
                        chunk = f'if type(_G["{fn}"]) == "function" then return _G["{fn}"]("{aq}") end; {code}'
                lwire = f"call#{escape_cell(rid)}#lua.exec#{encode_opaque_cell(chunk)}{RS}"
                rep = run_lua_wire(lwire)
                rp = parse_stream(rep, strict=False)
                if rp.rows and len(rp.rows[0].cells) >= 3 and rp.rows[0].cells[0].value == "ok":
                    res_txt = rp.rows[0].cells[2].value
                elif rp.rows and len(rp.rows[0].cells) >= 4 and rp.rows[0].cells[0].value == "err":
                    rc = 1; res_txt = rp.rows[0].cells[2].value + ":" + rp.rows[0].cells[3].value
                else:
                    res_txt = rep.rstrip(RS + AL)
            else:
                rc = 1; res_txt = "unknown_target:" + tgt
        except Exception as exc:
            rc = 1; res_txt = str(exc)
        out.append("#".join(escape_cell(x) for x in (rid, tgt, str(rc), res_txt)) + RS)
    emit("".join(out))

def boot_wire():
    vs = VIS
    rows = [
        "$shit#ver#!6.9",
        "$shit#name#!Shorthand" + vs + "Implicative" + vs + "Text",
        "$shit#boot#!1",
        "$shit#delim#row#!%A4",
        "$shit#delim#alias#!0x1E",
        "$shit#delim#spc#!%B7",
        "$shit#delim#nest#!@BYTES%21",
        "$shit#delim#close#!%A4%21",
        "$shit#rule#nl#!inert",
        "$shit#rule#inline#!preferred",
        "$shit#rule#depth#!leading" + vs + "%23",
        "$shit#rule#esc#!%25,%23,%A4,%24,%21,%B7,%0A,%0D,%09,%1E,%40",
        "$shit#ai#!no" + vs + "fences#no" + vs + "prose#reply" + vs + "inline" + vs + "shit" + vs + "only#ack=ok",
    ]
    return RS.join(rows) + RS + "!"

def parse_table(text):
    text = text.replace("\r\n", "\n").replace("\r", "\n")
    lines = [ln for ln in text.split("\n") if ln != ""]
    if not lines:
        fail("empty table")
    sep = "\t" if "\t" in lines[0] else ","
    rows = list(csv.reader(lines, delimiter=sep))
    cols = rows[0]
    body = rows[1:]
    for r in body:
        if len(r) != len(cols):
            fail("tabular row width mismatch")
    return cols, body

cmd = os.environ.get("SHIT_CMD", "")
rest = sys.argv[1:]
KNOWN = {"", "boot", "enc", "dec", "json", "unjson", "xml", "unxml", "tab", "csv", "sanitize", "check", "eat", "sheet", "spool", "batch", "-"}
try:
    joined_all = " ".join([cmd] + rest) if cmd else ""
    if has_inline_wire(cmd) or (cmd not in KNOWN and has_inline_wire(joined_all)):
        run_eat(joined_all)
    elif cmd == "" and not sys.stdin.isatty():
        piped = read_stream()
        if has_inline_wire(piped):
            run_eat(piped)
        else:
            emit("err#usage#eat" + VIS + "sheet" + VIS + "spool" + VIS + "enc" + VIS + "dec" + VIS + "json" + VIS + "unjson" + VIS + "xml" + VIS + "unxml" + VIS + "tab" + VIS + "csv" + VIS + "sanitize" + VIS + "boot" + VIS + "check" + RS)
            raise SystemExit(2)
    elif cmd in ("eat", "batch"):
        run_eat(body_from(rest) if rest else read_spool())
    elif cmd == "-":
        run_eat(read_stream())
    elif cmd == "spool":
        run_eat(read_spool())
    elif cmd == "sheet":
        raw_t = body_from(rest) if rest else read_spool()
        ex = extract_sheet(raw_t)
        if not ex:
            fail("no $#! or $shit# sheet found", 2)
        emit(ex)
    elif cmd == "boot":
        emit(boot_wire())
    elif cmd == "enc":
        path = "DOC"
        if len(rest) >= 2 and not is_file(rest[0]):
            path = rest[0]
            payload = body_from(rest[1:])
        elif len(rest) == 1 and not is_file(rest[0]) and rest[0] != "-":
            payload = rest[0]
        else:
            payload = body_from(rest)
        emit(encode_frame(path, payload.replace(" ", VIS)))
    elif cmd == "dec":
        path, payload, _used = decode_frame(body_from(rest))
        size = len(payload.encode("utf-8"))
        emit("path#" + path + RS + "size#" + str(size) + RS + "payload#" + payload + RS)
    elif cmd == "json":
        emit(json_str_to_shit(body_from(rest)))
    elif cmd == "unjson":
        emit(shit_to_json_str(body_from(rest)))
    elif cmd == "xml":
        emit(xml_to_shit(body_from(rest)))
    elif cmd == "unxml":
        emit(shit_to_xml(body_from(rest)))
    elif cmd == "tab":
        text = body_from(rest)
        flat = text.replace("\r", "").replace("\n", "")
        if RS in flat or flat.startswith("$shit#") or flat.startswith("$#!"):
            cols, rows = decode_tab(flat)
            emit(encode_tab(cols, rows))
        else:
            cols, rows = parse_table(text)
            emit(encode_tab(cols, rows))
    elif cmd == "csv":
        cols, rows = decode_tab(body_from(rest).replace("\r", "").replace("\n", ""))
        buf = StringIO()
        w = csv.writer(buf, lineterminator="\n")
        w.writerow(cols)
        w.writerows(rows)
        sys.stdout.buffer.write(buf.getvalue().encode("utf-8"))
        sys.stdout.buffer.flush()
    elif cmd == "sanitize":
        emit(sanitize_boundary(body_from(rest)))
    elif cmd == "check":
        txt = body_from(rest)
        res = parse_stream(txt)
        lf = txt.count("\n") + txt.count("\r")
        emit(f"status#ok#rows#{len(res.rows)}#directives#{len(res.directives)}#rawlf#{lf}{RS}")
    else:
        emit("err#usage#eat" + VIS + "sheet" + VIS + "spool" + VIS + "enc" + VIS + "dec" + VIS + "json" + VIS + "unjson" + VIS + "xml" + VIS + "unxml" + VIS + "tab" + VIS + "csv" + VIS + "sanitize" + VIS + "boot" + VIS + "check" + RS)
        raise SystemExit(2)
except SystemExit:
    raise
except Exception as exc:
    fail(str(exc))
PY
)
python3 -c "$driver" "$@"
