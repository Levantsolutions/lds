# shellcheck shell=bash disable=SC2034 # variables here are used by the .bats files that load this
# Shared setup for the client tests. Every test gets its own empty HOME, so no
# real configuration, key or state on this machine is read or touched.

bats_require_minimum_version 1.5.0

REPO="$(cd "$BATS_TEST_DIRNAME/../.." && pwd)"
BIN="$REPO/client/plugin/bin"
HOOKS="$REPO/client/plugin/hooks"
TEST_KEY="lu_test_0000000000000000000000000000000000000000"

isolate() {
  export HOME="$BATS_TEST_TMPDIR/home"
  mkdir -p "$HOME"
  export XDG_CONFIG_HOME="$HOME/.config"
  export XDG_STATE_HOME="$HOME/.state"
  unset LESSUSAGE_API_KEY LESSUSAGE_ENDPOINT LESSUSAGE_THRESHOLD_LINES LESSUSAGE_THRESHOLD_BYTES
  unset SHUNT_MIN_LINES MIN_LINES LESSUSAGE_DISABLE LESSUSAGE_TIMEOUT
  export PATH="$BIN:$PATH"
  WORK="$BATS_TEST_TMPDIR/work"
  mkdir -p "$WORK"
  cd "$WORK" || return 1
}

# Configure the client with the test key and the mock relay.
configure() {
  mkdir -p "$XDG_CONFIG_HOME/lessusage"
  printf 'api_key=%s\nendpoint=http://127.0.0.1:%s\n' "$TEST_KEY" "${LU_TEST_PORT:-1}" >"$XDG_CONFIG_HOME/lessusage/config"
  chmod 600 "$XDG_CONFIG_HOME/lessusage/config"
}

# make_file PATH LINES: a text file with that many lines of code-like text.
make_file() {
  mkdir -p "$(dirname "$1")"
  awk -v n="$2" 'BEGIN { for (i = 1; i <= n; i++) printf "export const value%d = %d; // line %d of the file\n", i, i, i }' >"$1"
}

start_mock_relay() {
  (cd "$REPO" && npx --no-install esbuild tests/support/mock-relay.ts --bundle --platform=node --format=esm \
    --target=node22 --packages=external --outfile=.dev/mock-relay.mjs --log-level=warning) || return 1
  node "$REPO/.dev/mock-relay.mjs" >"$BATS_FILE_TMPDIR/relay.out" 2>&1 &
  echo $! >"$BATS_FILE_TMPDIR/relay.pid"
  local i
  for i in $(seq 1 50); do
    LU_TEST_PORT="$(sed -n 's/^PORT=//p' "$BATS_FILE_TMPDIR/relay.out" 2>/dev/null)"
    [ -n "$LU_TEST_PORT" ] && break
    sleep 0.1
  done
  [ -n "$LU_TEST_PORT" ] || return 1
  export LU_TEST_PORT
}

stop_mock_relay() {
  [ -f "$BATS_FILE_TMPDIR/relay.pid" ] && kill "$(cat "$BATS_FILE_TMPDIR/relay.pid")" 2>/dev/null
  return 0
}

# Hook inputs, shaped like Claude Code's PreToolUse payloads.
read_input() { # FILE_PATH [LIMIT] [OFFSET] (an empty LIMIT or OFFSET is left out)
  jq -cn --arg p "$1" --arg c "$PWD" --arg l "${2:-}" --arg o "${3:-}" \
    '{hook_event_name: "PreToolUse", tool_name: "Read", tool_input: ({file_path: $p}
      + (if $l == "" then {} else {limit: ($l | tonumber)} end)
      + (if $o == "" then {} else {offset: ($o | tonumber)} end)), cwd: $c}'
}

bash_input() { # COMMAND
  jq -cn --arg cmd "$1" --arg c "$PWD" '{hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: {command: $cmd}, cwd: $c}'
}

decision() { # JSON on stdin -> deny | notice | allow
  local out
  out="$(cat)"
  if [ -z "$out" ]; then
    echo allow
  elif printf '%s' "$out" | jq -e '.hookSpecificOutput.permissionDecision == "deny"' >/dev/null; then
    echo deny
  elif printf '%s' "$out" | jq -e 'has("systemMessage")' >/dev/null; then
    echo notice
  else
    echo "unexpected: $out"
  fi
}
