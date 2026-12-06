# shellcheck shell=bash disable=SC2034
# (SC2034: the constants and LU_* result variables are used by the scripts that source this file.)
#
# Less Usage client: shared helpers for bulk-read, code-write, lessusage and the hooks.
#
# Portability: bash 3.2 (the macOS default) or later, curl 7.55+, jq 1.6+.
#   - no associative arrays, mapfile, ${var,,}, |& or other bash 4 features
#   - empty arrays are expanded with the ${a[@]+"${a[@]}"} idiom
#
# Security:
#   - the access key is never put on a command line (it would show in `ps`):
#     curl reads the Authorization header from a file descriptor
#   - files are streamed straight into curl; nothing is written to disk
#   - plain http is refused except to this computer (localhost)
#
# Copyright (c) 2026 Levant Digital Solutions Inc. (placeholder operating name). All rights reserved.

LU_VERSION="0.1.0"
# The published bundle replaces this with the site it was built for.
LU_DEFAULT_ENDPOINT="https://lessusage.netlify.app"

# The installer puts its own jq here when the computer has none.
if [ -d "${LESSUSAGE_HOME:-$HOME/.lessusage}/bin" ]; then
  case ":$PATH:" in
  *":${LESSUSAGE_HOME:-$HOME/.lessusage}/bin:"*) ;;
  *) PATH="$PATH:${LESSUSAGE_HOME:-$HOME/.lessusage}/bin" ;;
  esac
fi

# Exit codes shared by every command.
LU_EXIT_OK=0
LU_EXIT_USAGE=2    # the command was used wrongly; fix the command and run it again
LU_EXIT_FALLBACK=3 # Less Usage stepped aside; read or write the file normally

# Defaults.
LU_DEFAULT_THRESHOLD_LINES=350
LU_DEFAULT_THRESHOLD_BYTES=65536
LU_MAX_SEND_BYTES=4000000 # the relay accepts 5 MB of JSON; leave room for escaping
LU_MAX_FILES=64
LU_BYPASS_MINUTES=30
LU_PAUSE_LONG_MINUTES=30
LU_PAUSE_SHORT_MINUTES=5

lu_err() { printf '%s\n' "$*" >&2; }

lu_trim() {
  local s="$1"
  s="${s#"${s%%[![:space:]]*}"}"
  s="${s%"${s##*[![:space:]]}"}"
  printf '%s' "$s"
}

lu_config_dir() { printf '%s' "${XDG_CONFIG_HOME:-$HOME/.config}/lessusage"; }
lu_config_file() { printf '%s' "$(lu_config_dir)/config"; }
lu_state_dir() { printf '%s' "${XDG_STATE_HOME:-$HOME/.local/state}/lessusage"; }

# lu_config_get KEY: the value from the config file, or nothing. Never evaluated as code.
lu_config_get() {
  local file line k
  file="$(lu_config_file)"
  [ -r "$file" ] || return 0
  while IFS= read -r line || [ -n "$line" ]; do
    case "$line" in '' | '#'*) continue ;; esac
    case "$line" in *=*) ;; *) continue ;; esac
    k="$(lu_trim "${line%%=*}")"
    if [ "$k" = "$1" ]; then
      lu_trim "${line#*=}"
      return 0
    fi
  done <"$file"
}

lu_api_key() {
  if [ -n "${LESSUSAGE_API_KEY:-}" ]; then printf '%s' "$LESSUSAGE_API_KEY"; else lu_config_get api_key; fi
}

lu_endpoint() {
  local e="${LESSUSAGE_ENDPOINT:-}"
  [ -n "$e" ] || e="$(lu_config_get endpoint)"
  [ -n "$e" ] || e="$LU_DEFAULT_ENDPOINT"
  printf '%s' "${e%/}"
}

# Plain http would send code across the network unencrypted. Allow it only to this computer.
lu_endpoint_is_safe() {
  case "$1" in
  https://*) return 0 ;;
  http://localhost | http://localhost:* | http://localhost/*) return 0 ;;
  http://127.0.0.1 | http://127.0.0.1:* | http://127.0.0.1/*) return 0 ;;
  http://\[::1\] | http://\[::1\]:* | http://\[::1\]/*) return 0 ;;
  *) return 1 ;;
  esac
}

lu_positive_int() {
  case "$1" in '' | *[!0-9]*) return 1 ;; esac
  [ "$1" -gt 0 ]
}

lu_threshold_lines() {
  local v
  for v in "${LESSUSAGE_THRESHOLD_LINES:-}" "${SHUNT_MIN_LINES:-}" "${MIN_LINES:-}" "$(lu_config_get threshold_lines)"; do
    if lu_positive_int "$v"; then
      printf '%s' "$v"
      return 0
    fi
  done
  printf '%s' "$LU_DEFAULT_THRESHOLD_LINES"
}

lu_threshold_bytes() {
  local v
  for v in "${LESSUSAGE_THRESHOLD_BYTES:-}" "$(lu_config_get threshold_bytes)"; do
    if lu_positive_int "$v"; then
      printf '%s' "$v"
      return 0
    fi
  done
  printf '%s' "$LU_DEFAULT_THRESHOLD_BYTES"
}

lu_now() { date +%s; }

# 18400 -> 18,400
lu_commas() {
  local n="$1" out=""
  while [ "${#n}" -gt 3 ]; do
    out=",${n: -3}$out"
    n="${n:0:${#n}-3}"
  done
  printf '%s%s' "$n" "$out"
}

# Cents (fractional) -> "$0.0021"
lu_dollars() {
  awk -v c="${1:-0}" 'BEGIN { d = c / 100; if (d > 0 && d < 0.0001) printf "under $0.0001"; else printf "$%.4f", d }'
}

lu_sha256() {
  if command -v sha256sum >/dev/null 2>&1; then
    printf '%s' "$1" | sha256sum | awk '{print $1}'
  elif command -v shasum >/dev/null 2>&1; then
    printf '%s' "$1" | shasum -a 256 | awk '{print $1}'
  else
    printf '%s' "$1" | cksum | awk '{print $1 "-" $2}'
  fi
}

# Absolute path without resolving symlinks in the file name itself.
lu_abs_path() {
  local p="$1" base="${2:-$PWD}" dir
  case "$p" in /*) ;; *) p="$base/$p" ;; esac
  dir="$(cd "$(dirname "$p")" 2>/dev/null && pwd -P)" || {
    printf '%s' "$p"
    return 0
  }
  printf '%s/%s' "$dir" "$(basename "$p")"
}

# The path as sent to the relay: relative to the working directory when inside it,
# otherwise with the home directory shortened to ~ so a user name isn't sent.
lu_display_path() {
  local abs cwd
  abs="$(lu_abs_path "$1")"
  cwd="$(pwd -P)"
  case "$abs" in
  "$cwd"/*) printf '%s' "${abs#"$cwd"/}" ;;
  "$HOME"/*) printf '%s/%s' '~' "${abs#"$HOME"/}" ;; # a literal ~ hides the user name
  *) printf '%s' "$abs" ;;
  esac
}

lu_file_bytes() { wc -c <"$1" | tr -d '[:space:]'; }
lu_file_lines() { wc -l <"$1" | tr -d '[:space:]'; }

# True when the start of the file looks like text (no NUL bytes).
lu_is_text() {
  [ -s "$1" ] || return 1
  head -c 8192 "$1" | LC_ALL=C grep -Iq .
}

# Single-quote a value for display in a shell command.
lu_shell_quote() {
  local q="'\\''"
  printf "'%s'" "${1//\'/$q}"
}

# ---------------------------------------------------------------------------
# Fail-open state. Lets the hooks step aside instead of blocking again after
# Less Usage couldn't help, so an agent never loops between a block and a failure.
#   paused        until=<epoch> and reason=<text>: every Read is allowed until then
#   bypass/<hash> one path that just failed: allowed for LU_BYPASS_MINUTES
# ---------------------------------------------------------------------------

lu_state_init() {
  local d
  d="$(lu_state_dir)"
  (umask 077 && mkdir -p "$d/bypass") 2>/dev/null
}

lu_pause() { # MINUTES REASON
  local d until
  lu_state_init
  d="$(lu_state_dir)"
  until=$(($(lu_now) + $1 * 60))
  (umask 077 && printf 'until=%s\nreason=%s\n' "$until" "$2" >"$d/paused") 2>/dev/null
  rm -f "$d/paused.notified" 2>/dev/null
}

lu_resume() {
  local d
  d="$(lu_state_dir)"
  rm -f "$d/paused" "$d/paused.notified" 2>/dev/null
}

# Prints the pause reason and succeeds while a pause is active.
lu_paused_reason() {
  local f until line
  f="$(lu_state_dir)/paused"
  [ -r "$f" ] || return 1
  until=""
  while IFS= read -r line || [ -n "$line" ]; do
    case "$line" in until=*) until="${line#until=}" ;; esac
  done <"$f"
  lu_positive_int "$until" || return 1
  if [ "$until" -le "$(lu_now)" ]; then
    lu_resume
    return 1
  fi
  while IFS= read -r line || [ -n "$line" ]; do
    case "$line" in reason=*) printf '%s' "${line#reason=}" ;; esac
  done <"$f"
  return 0
}

lu_bypass_add() { # ABSOLUTE_PATH
  local d
  lu_state_init
  d="$(lu_state_dir)/bypass"
  (umask 077 && : >"$d/$(lu_sha256 "$1")") 2>/dev/null
}

lu_bypass_active() { # ABSOLUTE_PATH
  local f
  f="$(lu_state_dir)/bypass/$(lu_sha256 "$1")"
  [ -e "$f" ] || return 1
  if [ -n "$(find "$f" -mmin -"$LU_BYPASS_MINUTES" 2>/dev/null)" ]; then return 0; fi
  rm -f "$f" 2>/dev/null
  return 1
}

# ---------------------------------------------------------------------------
# Talking to the relay
# ---------------------------------------------------------------------------

lu_require_tools() {
  local missing=""
  command -v curl >/dev/null 2>&1 || missing="curl"
  command -v jq >/dev/null 2>&1 || missing="${missing:+$missing and }jq"
  if [ -n "$missing" ]; then
    lu_err "Less Usage needs $missing, which isn't installed on this computer. Run \`lessusage doctor\` for how to install it."
    return 1
  fi
  return 0
}

# lu_post PATH: request body on stdin. Prints the response body, then a final line
# with the HTTP status. Returns curl's exit code.
lu_post() {
  local url key
  url="$(lu_endpoint)$1"
  key="$(lu_api_key)"
  curl --silent --max-time "${LESSUSAGE_TIMEOUT:-40}" --connect-timeout 10 \
    --proto '=https,http' --request POST \
    --header 'content-type: application/json' \
    --header "user-agent: lessusage-client/$LU_VERSION" \
    --header @<(printf 'authorization: Bearer %s\n' "$key") \
    --data-binary @- --write-out '\n%{http_code}' "$url" 2>/dev/null
}

# Plain-English message for a curl failure.
lu_curl_message() {
  case "$1" in
  6) printf "Couldn't find the Less Usage service. Check this computer's internet connection." ;;
  7) printf "Couldn't connect to the Less Usage service. Check this computer's internet connection." ;;
  28) printf 'Less Usage took too long to answer.' ;;
  35 | 51 | 58 | 60 | 77 | 83 | 90 | 91) printf "Couldn't make a secure connection to Less Usage." ;;
  *) printf 'The connection to Less Usage failed.' ;;
  esac
}

# How long the hooks should step aside after a given relay error code.
lu_pause_minutes_for() {
  case "$1" in
  unauthorized | subscription_inactive | insufficient_balance | license_expired | not_configured) printf '%s' "$LU_PAUSE_LONG_MINUTES" ;;
  provider_busy | provider_unavailable | timeout | internal | network | bad_response | rate_limited) printf '%s' "$LU_PAUSE_SHORT_MINUTES" ;;
  *) printf '0' ;;
  esac
}

# Checks that the client is set up to talk to the relay. When it isn't, sets
# LU_FAIL_CODE and a person-facing LU_FAIL_MESSAGE and returns 1.
lu_check_ready() {
  local endpoint
  LU_FAIL_CODE=""
  LU_FAIL_MESSAGE=""
  if [ -z "$(lu_api_key)" ]; then
    LU_FAIL_CODE="not_configured"
    LU_FAIL_MESSAGE="It isn't set up on this computer yet. Run \`lessusage setup\` to add your access key."
    return 1
  fi
  endpoint="$(lu_endpoint)"
  if ! lu_endpoint_is_safe "$endpoint"; then
    LU_FAIL_CODE="not_configured"
    LU_FAIL_MESSAGE="It only sends code over an encrypted (https) connection, and the service address is set to $endpoint."
    return 1
  fi
  return 0
}

# lu_parse_response RAW CURL_EXIT_CODE: RAW is lu_post's output.
# On success sets LU_BODY and returns 0. On failure sets LU_FAIL_CODE and a
# person-facing LU_FAIL_MESSAGE and returns 1. (Call it in the current shell,
# not in a pipeline, so the variables survive.)
lu_parse_response() {
  local resp="$1" rc="$2" status
  LU_BODY=""
  LU_FAIL_CODE=""
  LU_FAIL_MESSAGE=""
  if [ "$rc" -ne 0 ]; then
    LU_FAIL_CODE="network"
    [ "$rc" -eq 28 ] && LU_FAIL_CODE="timeout"
    LU_FAIL_MESSAGE="$(lu_curl_message "$rc")"
    return 1
  fi
  status="${resp##*$'\n'}"
  LU_BODY="${resp%$'\n'*}"
  if [ "$status" = "200" ] && printf '%s' "$LU_BODY" | jq -e 'type == "object" and has("answer")' >/dev/null 2>&1; then
    return 0
  fi
  LU_FAIL_CODE="$(printf '%s' "$LU_BODY" | jq -r '.error.code // empty' 2>/dev/null)"
  LU_FAIL_MESSAGE="$(printf '%s' "$LU_BODY" | jq -r '.error.message // empty' 2>/dev/null)"
  if [ -z "$LU_FAIL_MESSAGE" ]; then
    LU_FAIL_CODE="bad_response"
    case "$status" in
    404 | 405) LU_FAIL_MESSAGE="The Less Usage service address looks wrong. Run \`lessusage doctor\` to check it." ;;
    502 | 503 | 504) LU_FAIL_MESSAGE="The Less Usage service is busy or took too long to answer." ;;
    *) LU_FAIL_MESSAGE="The Less Usage service gave an answer this tool couldn't read (HTTP $status)." ;;
    esac
  fi
  LU_BODY=""
  return 1
}

# lu_step_aside CODE MESSAGE INSTRUCTION ABSOLUTE_PATH...
# Records the fail-open state, prints the one-line notice and returns LU_EXIT_FALLBACK.
lu_step_aside() {
  local code="$1" message="$2" instruction="$3" minutes p
  shift 3
  minutes="$(lu_pause_minutes_for "$code")"
  if [ "$minutes" -gt 0 ]; then lu_pause "$minutes" "$message"; fi
  for p in "$@"; do lu_bypass_add "$p"; done
  lu_err "Less Usage couldn't help this time: $message $instruction"
  return "$LU_EXIT_FALLBACK"
}
