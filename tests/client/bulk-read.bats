#!/usr/bin/env bats
# bulk-read against a real relay (production handler + mock model) over HTTP.

load helpers

setup_file() { start_mock_relay; }
teardown_file() { stop_mock_relay; }

setup() {
  isolate
  configure
  make_file "$WORK/src/big.ts" 1200
}

@test "help and version" {
  run bulk-read --help
  [ "$status" -eq 0 ]
  [[ $output == *"Usage: bulk-read"* ]]
  run bulk-read --version
  [[ $output == *"0.1.0"* ]]
}

@test "answers: the answer on stdout, a one-line estimated saving on stderr" {
  run --separate-stderr bulk-read -q "Which values are exported?" -p src/big.ts
  [ "$status" -eq 0 ]
  [[ $output == *"MockAnswer"* ]]
  [[ $output == *"src/big.ts:1"* ]]
  [[ $stderr == "Less Usage: read 1 file (1,200 lines) for you. About "*" tokens stayed out of your context (estimated). Cost: \$"* ]]
}

@test "files can be listed without --paths, several at once" {
  make_file "$WORK/src/two.ts" 30
  run --separate-stderr bulk-read -q "What is here?" src/big.ts src/two.ts
  [ "$status" -eq 0 ]
  [[ $stderr == *"read 2 files (1,230 lines)"* ]]
}

@test "paths are sent relative to the project, and with ~ outside it (no user name)" {
  make_file "$HOME/elsewhere/notes.md" 10
  run bulk-read -q "What is here?" -p "$HOME/elsewhere/notes.md"
  [ "$status" -eq 0 ]
  [[ $output == *"~/elsewhere/notes.md:1"* ]]
  [[ $output != *"$HOME"* ]]
}

@test "--json prints the whole response" {
  run --separate-stderr bulk-read --json -q "x" -p src/big.ts
  [ "$status" -eq 0 ]
  printf '%s' "$output" | jq -e '.answer and .usage.input_units > 0 and .usage.cost_cents > 0 and .request_id' >/dev/null
}

@test "usage mistakes exit 2 with a plain explanation" {
  run bulk-read -p src/big.ts
  [ "$status" -eq 2 ]
  [[ $output == *"add your question"* ]]
  run bulk-read -q "x"
  [ "$status" -eq 2 ]
  [[ $output == *"list the files"* ]]
  run bulk-read -q "x" -p src/missing.ts
  [ "$status" -eq 2 ]
  [[ $output == *"doesn't exist"* ]]
  : >"$WORK/empty.ts"
  run bulk-read -q "x" -p empty.ts
  [ "$status" -eq 2 ]
  [[ $output == *"empty"* ]]
  head -c 5000 /dev/zero >"$WORK/blob.bin"
  run bulk-read -q "x" -p blob.bin
  [ "$status" -eq 2 ]
  [[ $output == *"isn't a text file"* ]]
  run bulk-read -q "x" --frobnicate src/big.ts
  [ "$status" -eq 2 ]
}

@test "more than 64 files is refused before anything is sent" {
  for i in $(seq 1 65); do echo "x$i" >"$WORK/f$i.txt"; done
  run bulk-read -q "x" -p f*.txt
  [ "$status" -eq 2 ]
  [[ $output == *"limit is 64"* ]]
}

@test "not set up: steps aside (exit 3), says how to fix it, and pauses the hook" {
  rm -f "$XDG_CONFIG_HOME/lessusage/config"
  run bulk-read -q "x" -p src/big.ts
  [ "$status" -eq 3 ]
  [[ $output == *"lessusage setup"* ]]
  [[ $output == *"Read the files normally instead."* ]]
  [ -e "$XDG_STATE_HOME/lessusage/paused" ]
}

@test "wrong key: plain-English message, exit 3, paused so the agent doesn't loop" {
  LESSUSAGE_API_KEY="lu_test_wrongwrongwrongwrongwrongwrongwrong" run bulk-read -q "x" -p src/big.ts
  [ "$status" -eq 3 ]
  [[ $output == *"wasn't recognised"* ]]
  [[ $output != *"401"* ]]
  [ -e "$XDG_STATE_HOME/lessusage/paused" ]
}

@test "model busy: exit 3, a short pause, and this path is let through by the hook" {
  run bulk-read -q "MOCK_BUSY" -p src/big.ts
  [ "$status" -eq 3 ]
  [[ $output == *"busy"* ]]
  [ -e "$XDG_STATE_HOME/lessusage/paused" ]
  [ "$(ls "$XDG_STATE_HOME/lessusage/bypass" | wc -l | tr -d ' ')" = 1 ]
  run bash -c "$(declare -f read_input); cd '$WORK'; read_input '$WORK/src/big.ts' | '$HOOKS/check-file-size'"
  [[ $output != *deny* ]]
}

@test "service unreachable: exit 3 with a connection message" {
  LESSUSAGE_ENDPOINT="http://127.0.0.1:1" run bulk-read -q "x" -p src/big.ts
  [ "$status" -eq 3 ]
  [[ $output == *"Couldn't connect"* ]]
}

@test "too slow: exit 3 with a timeout message" {
  LESSUSAGE_TIMEOUT=1 run bulk-read -q "MOCK_SLOW" -p src/big.ts
  [ "$status" -eq 3 ]
  [[ $output == *"took too long"* ]]
}

@test "plain http to another computer is refused before anything is sent" {
  LESSUSAGE_ENDPOINT="http://example.com" run bulk-read -q "x" -p src/big.ts
  [ "$status" -eq 3 ]
  [[ $output == *"encrypted (https)"* ]]
}

@test "a success ends an earlier pause" {
  . "$REPO/client/plugin/lib/common.sh"
  lu_pause 5 "earlier problem"
  run bulk-read -q "x" -p src/big.ts
  [ "$status" -eq 0 ]
  [ ! -e "$XDG_STATE_HOME/lessusage/paused" ]
}

@test "the access key never appears on a command line (ps)" {
  bulk-read -q "MOCK_SLOW" -p src/big.ts >/dev/null 2>&1 &
  pid=$!
  sleep 1
  listing="$(ps -eo args)"
  wait "$pid" || true
  [[ $listing == *"curl"* ]]
  [[ $listing != *"$TEST_KEY"* ]]
}

@test "file contents are never written to disk by the client" {
  marker="CANARY_$(date +%s)_$$"
  printf 'const secret = "%s";\n' "$marker" >"$WORK/secret.ts"
  run bulk-read -q "x" -p secret.ts
  [ "$status" -eq 0 ]
  run grep -rl "$marker" "$HOME"
  [ "$status" -ne 0 ]
}
