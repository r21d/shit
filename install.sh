#!/bin/sh
# SHIT v6.9 Linux installer. Copyright (c) 2026 r21d. Apache-2.0.
# curl -fsSL https://shit.r21d.com/install.sh | sh
# x86_64 and aarch64. No administrator rights.
# Installs into $HOME/.local/share/shit-r21d and $HOME/.local/bin/shit.
set -eu
umask 022

arch=$(uname -m)
case "$arch" in
  x86_64|amd64|aarch64|arm64) ;;
  *)
    printf '%s\n' "shit: unsupported architecture: $arch" >&2
    exit 1
    ;;
esac

if [ -z "${HOME:-}" ]; then
  printf '%s\n' 'shit: HOME is not set' >&2
  exit 1
fi

share="$HOME/.local/share/shit-r21d"
bindir="$HOME/.local/bin"
mkdir -p "$share/codecs/pwsh" "$share/codecs/python" "$bindir"

src=""
if [ -n "${SHIT_SRC_DIR:-}" ]; then
  src=$SHIT_SRC_DIR
else
  self_dir=$(CDPATH= cd -- "$(dirname -- "$0")" 2>/dev/null && pwd || true)
  if [ -n "$self_dir" ] && [ -f "$self_dir/cli/shit.sh" ]; then
    src=$self_dir
  fi
fi

base=${SHIT_BASE_URL:-https://shit.r21d.com}

fetch() {
  url=$1
  dest=$2
  mkdir -p "$(dirname "$dest")"
  curl -fsSL "$url" -o "$dest"
}

if [ -n "$src" ]; then
  cp "$src/cli/shit.sh" "$share/shit.sh"
  cp "$src/cli/shit.ps1" "$share/shit.ps1"
  if [ -f "$src/codecs/pwsh/ShitCodec.psm1" ]; then
    cp "$src/codecs/pwsh/ShitCodec.psm1" "$share/codecs/pwsh/ShitCodec.psm1"
    cp "$src/codecs/pwsh/ShitCodec.psm1" "$share/ShitCodec.psm1"
  fi
  if [ -f "$src/codecs/python/shit_codec.py" ]; then
    cp "$src/codecs/python/shit_codec.py" "$share/codecs/python/shit_codec.py"
  fi
  if [ -f "$src/BOOTSTRAP.shit" ]; then
    cp "$src/BOOTSTRAP.shit" "$share/BOOTSTRAP.shit"
  fi
else
  fetch "$base/cli/shit.sh" "$share/shit.sh"
  fetch "$base/cli/shit.ps1" "$share/shit.ps1"
  fetch "$base/codecs/pwsh/ShitCodec.psm1" "$share/codecs/pwsh/ShitCodec.psm1"
  cp "$share/codecs/pwsh/ShitCodec.psm1" "$share/ShitCodec.psm1"
  fetch "$base/codecs/python/shit_codec.py" "$share/codecs/python/shit_codec.py"
  fetch "$base/BOOTSTRAP.shit" "$share/BOOTSTRAP.shit" || true
fi

chmod 755 "$share/shit.sh"

cat > "$bindir/shit" << EOF
#!/bin/sh
exec '$share/shit.sh' "\$@"
EOF
chmod 755 "$bindir/shit"

want=$(printf '%s' '$DOC#12!hello'; printf '\302\267'; printf '%s' 'world'; printf '\302\244')
got=$("$bindir/shit" enc DOC "hello world" </dev/null)
if [ "$got" != "$want" ]; then
  printf '%s\n' 'shit: self-check failed' >&2
  exit 1
fi

printf '%s\n' 'shit v6.9 (r21d) https://shit.r21d.com'
