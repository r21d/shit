#!/bin/sh
# Linux CLI contract for SHIT v6.9. Copyright (c) 2026 r21d. Apache-2.0.
# Bash and pwsh on Linux. x86_64 and aarch64: these are scripts, no arch-specific code.
set -eu

root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
PW="${SHIT_PWSH:-}"
if [ -z "$PW" ]; then
  PW=$(command -v pwsh 2>/dev/null || true)
fi
if [ -z "$PW" ] && [ -x /tmp/pwsh/pwsh ]; then
  PW=/tmp/pwsh/pwsh
fi

fail=0
ok() { printf 'ok  %s\n' "$1"; }
bad() { printf 'FAIL %s\n' "$1" >&2; fail=1; }

python3 - "$root/cli/shit.ps1" "$root/cli/shit.sh" "$root/install.sh" "$root/tests/test_linux_cli.sh" << 'PY' || bad "ascii"
import pathlib, sys
for p in sys.argv[1:]:
    path = pathlib.Path(p)
    if not path.is_file():
        raise SystemExit("missing " + p)
    b = path.read_bytes()
    if any(x > 127 for x in b) or b"\r" in b:
        raise SystemExit("not 7-bit LF ascii: " + p)
text = pathlib.Path(sys.argv[1]).read_text("ascii")
if "$input" in text:
    raise SystemExit("shit.ps1 references $input")
print("ok  ascii sources")
PY

stage=$(mktemp -d)
trap 'rm -rf "$stage"' EXIT
mkdir -p "$stage/src/cli" "$stage/src/codecs/pwsh" "$stage/src/codecs/python" "$stage/work" "$stage/flat"
cp "$root/cli/shit.ps1" "$stage/src/cli/shit.ps1"
cp "$root/cli/shit.sh" "$stage/src/cli/shit.sh"
cp "$root/install.sh" "$stage/src/install.sh"
chmod +x "$stage/src/cli/shit.sh" "$stage/src/install.sh"

codec_psm=""
codec_py=""
boot=""
for c in "$root/codecs/pwsh/ShitCodec.psm1" /tmp/shit/ShitCodec.psm1; do
  if [ -f "$c" ]; then codec_psm=$c; break; fi
done
for c in "$root/codecs/python/shit_codec.py" /tmp/pycodec/shit_codec.py /tmp/shit_codec.py; do
  if [ -f "$c" ]; then codec_py=$c; break; fi
done
for b in "$root/BOOTSTRAP.shit" /tmp/shit/BOOTSTRAP.shit; do
  if [ -f "$b" ]; then boot=$b; break; fi
done
if [ -z "$codec_psm" ] || [ -z "$codec_py" ] || [ -z "$boot" ]; then
  echo "need ShitCodec.psm1, shit_codec.py, and BOOTSTRAP.shit" >&2
  exit 127
fi
cp "$codec_psm" "$stage/src/codecs/pwsh/ShitCodec.psm1"
cp "$codec_py" "$stage/src/codecs/python/shit_codec.py"
cp "$boot" "$stage/src/BOOTSTRAP.shit"
# Flat layout has no BOOTSTRAP.shit, so boot must come from the parenthesized builder.
cp "$root/cli/shit.ps1" "$stage/flat/shit.ps1"
cp "$codec_psm" "$stage/flat/ShitCodec.psm1"

SHIT="$stage/src/cli/shit.sh"
export SHIT_PWSH="$PW"

frame_hello() {
  printf '%s' '$DOC#12!hello'
  printf '\302\267'
  printf '%s' 'world'
  printf '\302\244'
}

assert_eq() {
  name=$1
  want=$2
  got=$3
  if cmp -s "$want" "$got"; then
    ok "$name"
  else
    bad "$name"
    python3 -c 'import pathlib,sys; print(" want", pathlib.Path(sys.argv[1]).read_bytes()); print(" got ", pathlib.Path(sys.argv[2]).read_bytes())' "$want" "$got" >&2
  fi
}

no_break() {
  name=$1
  file=$2
  if python3 - "$name" "$file" << 'PY'
import pathlib, sys
name, path = sys.argv[1], sys.argv[2]
b = pathlib.Path(path).read_bytes()
if b"\n" in b or b"\r" in b:
    raise SystemExit("raw break in " + name + " " + repr(b))
PY
  then
    ok "$name"
  else
    bad "$name"
  fi
}

run_boot_builder() {
  if [ -z "$PW" ] || [ ! -x "$PW" ]; then
    echo "pwsh not installed; builder check skipped" >&2
    return 0
  fi
  "$PW" -NoProfile -File "$stage/flat/shit.ps1" boot > "$stage/boot.builder"
  python3 - "$boot" "$stage/boot.builder" << 'PY' || return 1
import pathlib, sys
want = pathlib.Path(sys.argv[1]).read_bytes()
got = pathlib.Path(sys.argv[2]).read_bytes()
if got != want:
    raise SystemExit("builder boot mismatch %d vs %d" % (len(got), len(want)))
if len(got) != 409 or b"\n" in got or b"\r" in got:
    raise SystemExit("builder boot not 409 clean bytes")
phrase = b"Shorthand\xc2\xb7Implicative\xc2\xb7Text"
broken = b"\xc2\xa4\xc2\xb7\xc2\xa4"
if phrase not in got or broken in got:
    raise SystemExit("visible space was split into its own row")
PY
}

cd "$stage/work"

if ! run_boot_builder; then
  bad "boot builder is not the 409-byte seed"
else
  ok "boot builder matches BOOTSTRAP.shit"
fi

one_locale() {
  loc=$1
  # boot
  LC_ALL=$loc "$SHIT" boot > "$stage/boot.out"
  assert_eq "$loc boot == BOOTSTRAP.shit" "$boot" "$stage/boot.out"
  python3 - "$stage/boot.out" << 'PY' || bad "$loc boot shape"
import pathlib, sys
b = pathlib.Path(sys.argv[1]).read_bytes()
if len(b) != 409 or b"\n" in b or b"\r" in b:
    raise SystemExit("boot length/breaks")
if b"Shorthand\xc2\xb7Implicative\xc2\xb7Text" not in b:
    raise SystemExit("missing Shorthand middot Implicative")
if b"\xc2\xa4\xc2\xb7\xc2\xa4" in b:
    raise SystemExit("split middot row")
PY
  ok "$loc boot shape"

  frame_hello > "$stage/hello.want"

  LC_ALL=$loc "$SHIT" enc DOC "hello world" </dev/null > "$stage/enc.null"
  assert_eq "$loc enc DOC arg, stdin /dev/null" "$stage/hello.want" "$stage/enc.null"

  LC_ALL=$loc "$SHIT" enc DOC "hello world" > "$stage/enc.arg"
  assert_eq "$loc enc DOC arg" "$stage/hello.want" "$stage/enc.arg"

  printf 'hello world' | LC_ALL=$loc "$SHIT" enc > "$stage/enc.pipe"
  assert_eq "$loc pipe enc" "$stage/hello.want" "$stage/enc.pipe"

  code=0
  printf 'hello world' | LC_ALL=$loc "$SHIT" enc > "$stage/enc.pipe" || code=$?
  if [ "$code" -ne 0 ]; then bad "$loc pipe enc exit $code"; else ok "$loc pipe enc exit 0"; fi

  code=0
  printf '%s' '{"a":1}' | LC_ALL=$loc "$SHIT" json > "$stage/json.out" || code=$?
  if [ "$code" -ne 0 ]; then bad "$loc json exit $code"; else ok "$loc json exit 0"; fi
  no_break "$loc json inline" "$stage/json.out"

  for pair in "enc|$stage/enc.pipe" "dec|$stage/dec.out" "unjson|$stage/unjson.out" "tab|$stage/tab.out" "sanitize|$stage/san.out" "boot|$stage/boot.out"; do
    :
  done

  LC_ALL=$loc "$SHIT" dec "$stage/enc.pipe" </dev/null > "$stage/dec.out"
  no_break "$loc dec inline" "$stage/dec.out"

  printf '%s' '{"a":1}' | LC_ALL=$loc "$SHIT" json | LC_ALL=$loc "$SHIT" unjson > "$stage/unjson.out"
  no_break "$loc unjson inline" "$stage/unjson.out"
  printf '%s' '{"a":1}' > "$stage/json.want"
  assert_eq "$loc unjson round-trip" "$stage/json.want" "$stage/unjson.out"

  printf 'name,age\nada,3\n' | LC_ALL=$loc "$SHIT" tab > "$stage/tab.out"
  no_break "$loc tab inline" "$stage/tab.out"

  printf 'hello\nworld\r\n' | LC_ALL=$loc "$SHIT" sanitize > "$stage/san.out"
  no_break "$loc sanitize inline" "$stage/san.out"
  no_break "$loc enc inline" "$stage/enc.pipe"
  no_break "$loc boot inline" "$stage/boot.out"

  # Auto-inline $#!eat, sheet extraction, piped spool, and $#!tab parity
  eat_wire=$(printf '$#!eat#6.9\302\2441#local#echo\302\267ax\302\244!')
  LC_ALL=$loc "$SHIT" "$eat_wire" </dev/null > "$stage/eat.arg.out"
  no_break "$loc auto-inline eat" "$stage/eat.arg.out"
  python3 - "$stage/eat.arg.out" << 'PY' || bad "$loc auto-inline eat output"
import pathlib, sys
s = pathlib.Path(sys.argv[1]).read_bytes().decode("utf-8")
if "$shit#codec#tab#!6.9" not in s or "1#local#0#ax" not in s:
    raise SystemExit(repr(s))
PY

  printf '%s' "$eat_wire" | LC_ALL=$loc "$SHIT" spool > "$stage/spool.out"
  no_break "$loc spool inline" "$stage/spool.out"
  assert_eq "$loc spool matches auto-inline" "$stage/eat.arg.out" "$stage/spool.out"

  printf 'prose $!keep#path#! then\n```shit\n$#!eat#6.9\302\2441#local#ok\302\244!\n```\nnoise\n' | LC_ALL=$loc "$SHIT" sheet > "$stage/sheet.out"
  no_break "$loc sheet inline" "$stage/sheet.out"
  python3 - "$stage/sheet.out" << 'PY' || bad "$loc sheet extract"
import pathlib, sys
b = pathlib.Path(sys.argv[1]).read_bytes()
want = b"$#!eat#6.9\xc2\xa41#local#ok\xc2\xa4!"
if b != want:
    raise SystemExit((b, want))
PY

  printf '$#!tab#6.9\302\244c0#c1\302\244x#y\302\244' | LC_ALL=$loc "$SHIT" tab > "$stage/slugtab.out"
  no_break "$loc slug tab inline" "$stage/slugtab.out"

  hdr_wire=$(printf 'id#target#rc#out\302\2441#local#echo\302\267kept\302\244')
  printf '%s' "$hdr_wire" | LC_ALL=$loc "$SHIT" eat > "$stage/hdrguard.out"
  no_break "$loc eat header guard" "$stage/hdrguard.out"
  python3 - "$stage/hdrguard.out" << 'PY' || bad "$loc eat header guard"
import pathlib, sys
s = pathlib.Path(sys.argv[1]).read_bytes().decode("utf-8")
if "unknown_target:target" in s or "1#local#0#kept" not in s:
    raise SystemExit(repr(s))
PY
}

one_locale C.UTF-8
one_locale C

# install.sh: user prefix, no root, self-check, version line
home="$stage/home"
mkdir -p "$home"
if LC_ALL=C.UTF-8 HOME="$home" SHIT_SRC_DIR="$stage/src" SHIT_PWSH="$PW" sh "$stage/src/install.sh" > "$stage/install.out"; then
  ok "install.sh exit 0"
else
  bad "install.sh failed"
fi
python3 - "$stage/install.out" << 'PY' || bad "install version line"
import pathlib, sys
b = pathlib.Path(sys.argv[1]).read_bytes()
if b != b"shit v6.9 (r21d) https://shit.r21d.com\n":
    raise SystemExit(repr(b))
PY
ok "install prints shit v6.9 (r21d)"
if [ -x "$home/.local/bin/shit" ] && [ -d "$home/.local/share/shit-r21d" ]; then
  ok "install prefix"
else
  bad "install prefix missing"
fi
frame_hello > "$stage/hello.want"
HOME="$home" PATH="$home/.local/bin:$PATH" SHIT_PWSH="$PW" "$home/.local/bin/shit" enc DOC "hello world" </dev/null > "$stage/installed.enc"
assert_eq "installed shit enc" "$stage/hello.want" "$stage/installed.enc"

if [ "$fail" -ne 0 ]; then
  echo "linux cli contract failed" >&2
  exit 1
fi
echo "linux cli contract passed on $(uname -m)"
