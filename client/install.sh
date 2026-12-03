#!/usr/bin/env bash
#
# Less Usage installer.
#
#   - copies the Less Usage tools to ~/.lessusage
#   - puts bulk-read, code-write and lessusage on your PATH (~/.local/bin)
#   - if Claude Code is installed, adds the Less Usage plugin to it
#   - asks for your access key if you haven't added one yet
#
# Run it again at any time to update; your settings are kept.
# Phase 0: runs from a copy of the source. The lessusage.com installer (Phase 3)
# downloads a signed, checksummed bundle and then runs these same steps.
#
# Copyright (c) 2026 Levant Digital Solutions Inc. (placeholder operating name). All rights reserved.

set -eo pipefail

SRC="$(cd -P "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DEST="${LESSUSAGE_HOME:-$HOME/.lessusage}"
BIN_DIR="${LESSUSAGE_BIN_DIR:-$HOME/.local/bin}"
SKIP_CLAUDE="${LESSUSAGE_SKIP_CLAUDE:-0}"

say() { printf '%s\n' "$*"; }
step() { printf '\n%s\n' "$*"; }

for tool in curl jq; do
  if ! command -v "$tool" >/dev/null 2>&1; then
    say "Less Usage needs $tool, which isn't installed on this computer."
    case "$(uname -s)" in
    Darwin) say "Install it with Homebrew (brew install $tool), then run this installer again." ;;
    *) say "Install it with your package manager (for example: sudo apt install $tool), then run this installer again." ;;
    esac
    exit 1
  fi
done

step "1/3  Copying Less Usage to $DEST"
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

step "2/3  Adding the commands to $BIN_DIR"
mkdir -p "$BIN_DIR"
for cmd in bulk-read code-write lessusage; do
  ln -sf "$DEST/marketplace/plugin/bin/$cmd" "$BIN_DIR/$cmd"
done
say "     bulk-read, code-write and lessusage are installed."
case ":$PATH:" in
*":$BIN_DIR:"*) ;;
*)
  say "     Note: $BIN_DIR isn't on your PATH yet. Add this line to your shell profile (~/.zshrc or ~/.bashrc):"
  say "       export PATH=\"$BIN_DIR:\$PATH\""
  ;;
esac

step "3/3  Connecting to Claude Code"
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

if [ -z "${LESSUSAGE_API_KEY:-}" ] && ! grep -q '^api_key=' "${XDG_CONFIG_HOME:-$HOME/.config}/lessusage/config" 2>/dev/null; then
  if [ -t 0 ]; then
    step "Last step: your access key"
    "$BIN_DIR/lessusage" setup
  else
    step "Last step: run \`lessusage setup\` and paste your access key from your Less Usage dashboard."
  fi
fi

step "All set. Run \`lessusage doctor\` at any time to check everything is working."
