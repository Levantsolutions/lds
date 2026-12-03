# shellcheck shell=bash disable=SC2034
#
# Less Usage client: shared logic for the Claude Code PreToolUse hooks.
#
# A hook must never get in the agent's way by accident. Every path that isn't a
# deliberate block ends in "allow": exit 0 with no decision, so Claude Code's own
# permission rules apply exactly as if the hook weren't there. The hook never
# returns "allow" itself, because that would skip the user's permission prompts.
#
# Copyright (c) 2026 Levant Digital Solutions Inc. (placeholder operating name). All rights reserved.

LU_HOOK_LINES=0
LU_HOOK_BYTES=0
LU_HOOK_NOTICE=""
LU_SEP=$'\x1f'

# Succeeds when the file is a text file over the line or size threshold.
# Sets LU_HOOK_LINES and LU_HOOK_BYTES.
lu_hook_large_file() {
  local f="$1" lower
  [ -f "$f" ] && [ -r "$f" ] || return 1
  lower="$(printf '%s' "$f" | tr '[:upper:]' '[:lower:]')"
  case "$lower" in
  *.png | *.jpg | *.jpeg | *.gif | *.webp | *.bmp | *.ico | *.tif | *.tiff | *.heic | *.avif | *.pdf | *.ipynb) return 1 ;;
  esac
  LU_HOOK_BYTES="$(lu_file_bytes "$f")"
  LU_HOOK_LINES="$(lu_file_lines "$f")"
  if [ "$LU_HOOK_LINES" -le "$(lu_threshold_lines)" ] && [ "$LU_HOOK_BYTES" -le "$(lu_threshold_bytes)" ]; then
    return 1
  fi
  lu_is_text "$f"
}

# Succeeds when the hook may block a read of this path right now. When it may
# not because Less Usage is paused or not set up, sets LU_HOOK_NOTICE to a
# one-time message for the person.
lu_hook_may_block() {
  local abs="$1" reason marker
  [ "${LESSUSAGE_DISABLE:-}" = "1" ] && return 1
  if [ -z "$(lu_api_key)" ]; then
    lu_state_init
    marker="$(lu_state_dir)/setup.notified"
    if [ -z "$(find "$marker" -mmin -1440 2>/dev/null)" ]; then
      (umask 077 && : >"$marker") 2>/dev/null
      LU_HOOK_NOTICE="Less Usage is installed but not set up, so large files are being read normally. Run \`lessusage setup\` in a terminal to start saving tokens."
    fi
    return 1
  fi
  if reason="$(lu_paused_reason)"; then
    marker="$(lu_state_dir)/paused.notified"
    if [ ! -e "$marker" ]; then
      (umask 077 && : >"$marker") 2>/dev/null
      LU_HOOK_NOTICE="Less Usage is stepping aside for a few minutes, so files are being read normally. Reason: $reason"
    fi
    return 1
  fi
  lu_bypass_active "$abs" && return 1
  return 0
}

lu_hook_deny() { # REASON
  jq -cn --arg r "$1" '{hookSpecificOutput: {hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: $r}}'
}

lu_hook_notice() { # MESSAGE (shown to the person; does not change the decision)
  jq -cn --arg m "$1" '{systemMessage: $m}'
}

# The block message. It is read by the agent, and shown to the person.
lu_hook_reason() { # ABS_PATH [EXTRA_HINT]
  local abs="$1" hint="${2:-}" tokens threshold
  threshold="$(lu_threshold_lines)"
  tokens=$((LU_HOOK_BYTES / 4))
  printf '%s' "Less Usage: $(basename "$abs") is a large file ($(lu_commas "$LU_HOOK_LINES") lines, about $(lu_commas "$tokens") tokens). Instead of reading it whole, ask about it; you get back only the parts you need, with line numbers:
bulk-read --question \"<what you need to know>\" --paths $(lu_shell_quote "$abs")
To change the file, first read only the lines you need: Read with offset and limit (up to $threshold lines at a time).${hint:+
$hint}"
}
