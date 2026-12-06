#!/usr/bin/env bash
#
# Less Usage installer (Mac, Linux, and Windows with Git Bash).
#
#   - copies the Less Usage tools to ~/.lessusage
#   - adds jq, checked against its published checksum, if this computer has none
#   - puts bulk-read, code-write and lessusage on your PATH (~/.local/bin)
#   - if Claude Code is installed, adds the Less Usage plugin to it
#   - connects this computer: your browser opens, you click Allow
#
# Run it again at any time to update; your settings are kept. The usual way to
# run it is the one line on the Connect apps page, which downloads the published
# bundle, checks its checksum, and runs this file from it.
#
# Copyright (c) 2026 Levant Digital Solutions Inc. (placeholder operating name). All rights reserved.

set -eo pipefail

SRC="$(cd -P "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DEST="${LESSUSAGE_HOME:-$HOME/.lessusage}"
BIN_DIR="${LESSUSAGE_BIN_DIR:-$HOME/.local/bin}"
SKIP_CLAUDE="${LESSUSAGE_SKIP_CLAUDE:-0}"
SKIP_CONNECT="${LESSUSAGE_SKIP_CONNECT:-0}"

# jq 1.8.1, from github.com/jqlang/jq/releases (its sha256sum.txt).
JQ_VERSION="1.8.1"
JQ_BASE="${LESSUSAGE_JQ_BASE:-https://github.com/jqlang/jq/releases/download/jq-$JQ_VERSION}"

say() { printf '%s\n' "$*"; }
step() { printf '\n%s\n' "$*"; }
fail() {
  say "$*" >&2
  exit 1
}

sha256_of() {
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$1" | awk '{print $1}'
  elif command -v shasum >/dev/null 2>&1; then
    shasum -a 256 "$1" | awk '{print $1}'
  else
    openssl dgst -sha256 "$1" | awk '{print $NF}'
  fi
}

# The jq build for this computer, and its published checksum.
jq_asset() {
  local os arch
  os="$(uname -s 2>/dev/null)"
  arch="$(uname -m 2>/dev/null)"
  case "$os/$arch" in
  Darwin/arm64) echo "jq-macos-arm64 a9fe3ea2f86dfc72f6728417521ec9067b343277152b114f4e98d8cb0e263603" ;;
  Darwin/x86_64) echo "jq-macos-amd64 e80dbe0d2a2597e3c11c404f03337b981d74b4a8504b70586c354b7697a7c27f" ;;
  Linux/x86_64 | Linux/amd64) echo "jq-linux-amd64 020468de7539ce70ef1bceaf7cde2e8c4f2ca6c3afb84642aabc5c97d9fc2a0d" ;;
  Linux/aarch64 | Linux/arm64) echo "jq-linux-arm64 6bc62f25981328edd3cfcfe6fe51b073f2d7e7710d7ef7fcdac28d4e384fc3d4" ;;
  MINGW*/x86_64 | MSYS*/x86_64 | CYGWIN*/x86_64) echo "jq-windows-amd64.exe 23cb60a1354eed6bcc8d9b9735e8c7b388cd1fdcb75726b93bc299ef22dd9334" ;;
  *) return 1 ;;
  esac
}

command -v curl >/dev/null 2>&1 || fail "Less Usage needs curl, which isn't on this computer. Install curl, then run this again."

step "1/4  Copying Less Usage to $DEST"
mkdir -p "$DEST"
staging="$DEST/.marketplace.new"
rm -rf "$staging"
mkdir -p "$staging"
cp -R "$SRC/.claude-plugin" "$SRC/plugin" "$staging/"
chmod +x "$staging/plugin/bin/"* "$staging/plugin/hooks/check-"*
rm -rf "$DEST/marketplace.old"
[ -d "$DEST/marketplace" ] && mv "$DEST/marketplace" "$DEST/marketplace.old"
mv "$staging" "$DEST/marketplace"
rm -rf "$DEST/marketplace.old"
say "     Done."

step "2/4  Checking for jq"
if command -v jq >/dev/null 2>&1 && ! jq --version 2>/dev/null | grep -Eq '^jq-1\.[0-5](\.|$)'; then
  say "     $(jq --version) is already installed."
elif [ -x "$DEST/bin/jq" ] || [ -x "$DEST/bin/jq.exe" ]; then
  say "     Using the jq Less Usage added before."
else
  asset="$(jq_asset)" || fail "Less Usage needs jq 1.6 or later, and there's no ready-made jq for this computer. Install jq, then run this again."
  name="${asset%% *}"
  want="${asset##* }"
  target="$DEST/bin/jq"
  case "$name" in *.exe) target="$DEST/bin/jq.exe" ;; esac
  mkdir -p "$DEST/bin"
  tmp="$target.download.$$"
  curl --fail --silent --show-error --location --max-time 120 -o "$tmp" "$JQ_BASE/$name" || {
    rm -f "$tmp"
    fail "Couldn't download jq. Check the internet connection and run this again."
  }
  if [ "$(sha256_of "$tmp")" != "$want" ]; then
    rm -f "$tmp"
    fail "The jq download didn't match its published checksum, so it wasn't installed. Please run this again."
  fi
  chmod +x "$tmp"
  mv "$tmp" "$target"
  say "     Added jq $JQ_VERSION for Less Usage (checksum checked)."
fi

step "3/4  Adding the commands to $BIN_DIR"
mkdir -p "$BIN_DIR"
for cmd in bulk-read code-write lessusage; do
  ln -sf "$DEST/marketplace/plugin/bin/$cmd" "$BIN_DIR/$cmd"
done
say "     bulk-read, code-write and lessusage are installed."
case ":$PATH:" in
*":$BIN_DIR:"*) ;;
*)
  say "     To run them by name in a new terminal, add this line to your shell profile (~/.zshrc or ~/.bashrc):"
  say "       export PATH=\"$BIN_DIR:\$PATH\""
  say "     Claude Code finds them without it."
  ;;
esac

step "4/4  Connecting to Claude Code"
if [ "$SKIP_CLAUDE" = "1" ]; then
  say "     Skipped."
elif command -v claude >/dev/null 2>&1; then
  if claude plugin marketplace list 2>/dev/null | grep -q 'lessusage'; then
    claude plugin marketplace update lessusage >/dev/null
  else
    claude plugin marketplace add "$DEST/marketplace" >/dev/null
  fi
  if claude plugin list 2>/dev/null | grep -q 'lessusage@lessusage'; then
    claude plugin update lessusage@lessusage >/dev/null 2>&1 || true
  else
    claude plugin install lessusage@lessusage >/dev/null
  fi
  say "     The Less Usage plugin is installed. It takes effect in new Claude Code sessions."
else
  say "     Claude Code isn't installed here, so this step was skipped."
  say "     bulk-read and code-write still work from any terminal or other coding agent."
fi

if [ "$SKIP_CONNECT" != "1" ] && [ -z "${LESSUSAGE_API_KEY:-}" ] && ! grep -q '^api_key=' "${XDG_CONFIG_HOME:-$HOME/.config}/lessusage/config" 2>/dev/null; then
  step "Last step: connect this computer"
  # Works when this script is piped into bash too: nothing is read from the keyboard.
  "$DEST/marketplace/plugin/bin/lessusage" setup --connect </dev/null ||
    say "Not connected yet. Run \`lessusage setup\` when you're ready."
fi

step "All set. Run \`lessusage doctor\` at any time to check everything is working."
