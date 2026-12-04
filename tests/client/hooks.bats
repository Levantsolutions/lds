#!/usr/bin/env bats
# The Claude Code hooks: what they block, what they let through, and that they
# never get in the way when Less Usage can't help.

load helpers

setup() {
  isolate
  configure
  make_file "$WORK/src/big.ts" 1200
  make_file "$WORK/src/small.ts" 40
}

read_hook() { read_input "$@" | "$HOOKS/check-file-size"; }
bash_hook() { bash_input "$1" | "$HOOKS/check-bash-read"; }

# --- Read ---------------------------------------------------------------

@test "Read: a small file is allowed" {
  run read_hook "$WORK/src/small.ts"
  [ "$status" -eq 0 ]
  [ -z "$output" ]
}

@test "Read: a large file is blocked with the exact bulk-read command" {
  run read_hook "$WORK/src/big.ts"
  [ "$status" -eq 0 ]
  [ "$(printf '%s' "$output" | decision)" = deny ]
  reason="$(printf '%s' "$output" | jq -r .hookSpecificOutput.permissionDecisionReason)"
  [[ $reason == *"1,200 lines"* ]]
  [[ $reason == *"bulk-read --question"* ]]
  [[ $reason == *"--paths '$WORK/src/big.ts'"* ]]
  [[ $reason == *"offset and limit"* ]]
  [[ $reason == *"Use bulk-read to answer your question"* ]]
  [[ $reason == *"rather than Grep plus partial reads"* ]]
}

@test "Read: the token estimate uses about 1.9 bytes per token (measured on real code)" {
  bytes="$(wc -c <"$WORK/src/big.ts" | tr -d ' ')"
  run read_hook "$WORK/src/big.ts"
  reason="$(printf '%s' "$output" | jq -r .hookSpecificOutput.permissionDecisionReason)"
  expected="$(echo $((bytes * 10 / 19)) | sed -E ':a;s/^([0-9]+)([0-9]{3})/\1,\2/;ta')"
  [[ $reason == *"about $expected tokens"* ]]
}

@test "Read: over 256 KB, a whole-file read is left to Claude Code, which refuses it itself" {
  head -c 300000 /dev/zero | tr '\0' 'x' | fold -w 100 >"$WORK/src/huge.ts"
  run read_hook "$WORK/src/huge.ts"
  [ "$status" -eq 0 ]
  [ -z "$output" ]
}

@test "Read: over 256 KB, a large portion is blocked with Grep-or-bulk-read advice; a small one is allowed" {
  head -c 300000 /dev/zero | tr '\0' 'x' | fold -w 100 >"$WORK/src/huge.ts"
  # limit 2000; limit 2000 from line 100; and offset alone (Claude Code then reads 2,000 lines).
  for case in "2000|" "2000|100" "|100"; do
    run read_hook "$WORK/src/huge.ts" "${case%|*}" "${case#*|}"
    [ "$(printf '%s' "$output" | decision)" = deny ]
    reason="$(printf '%s' "$output" | jq -r .hookSpecificOutput.permissionDecisionReason)"
    [[ $reason == *"very large file"* ]]
    [[ $reason == *"Grep is cheapest"* ]]
    [[ $reason == *"bulk-read --question"* ]]
  done
  run read_hook "$WORK/src/huge.ts" 300 1000
  [ -z "$output" ]
}

@test "Read: over 256 KB, overriding Claude Code's refusal (allow_large) is still blocked" {
  head -c 300000 /dev/zero | tr '\0' 'x' | fold -w 100 >"$WORK/src/huge.ts"
  run bash -c "jq -cn --arg p '$WORK/src/huge.ts' '{hook_event_name: \"PreToolUse\", tool_name: \"Read\", tool_input: {file_path: \$p, allow_large: true}}' | '$HOOKS/check-file-size'"
  [ "$(printf '%s' "$output" | decision)" = deny ]
  reason="$(printf '%s' "$output" | jq -r .hookSpecificOutput.permissionDecisionReason)"
  [[ $reason == *"bulk-read --question"* ]]
}

@test "Read: at or under 256 KB, a whole-file read is still blocked" {
  head -c 250000 /dev/zero | tr '\0' 'x' | fold -w 100 >"$WORK/src/under.ts"
  run read_hook "$WORK/src/under.ts"
  [ "$(printf '%s' "$output" | decision)" = deny ]
  reason="$(printf '%s' "$output" | jq -r .hookSpecificOutput.permissionDecisionReason)"
  [[ $reason == *"Use bulk-read to answer your question"* ]]
}

@test "Read: the block never says allow (the user's permission rules still apply)" {
  run read_hook "$WORK/src/small.ts"
  [[ $output != *'"allow"'* ]]
  run read_hook "$WORK/src/big.ts"
  [[ $output != *'"allow"'* ]]
}

@test "Read: a targeted read (limit at or under the threshold) is allowed" {
  run read_hook "$WORK/src/big.ts" 350
  [ -z "$output" ]
  run read_hook "$WORK/src/big.ts" 351
  [ "$(printf '%s' "$output" | decision)" = deny ]
}

@test "Read: a relative path is resolved against the session's working directory" {
  run read_hook "src/big.ts"
  [ "$(printf '%s' "$output" | decision)" = deny ]
}

@test "Read: images, PDFs and notebooks are never blocked" {
  for ext in png PDF ipynb jpeg; do
    make_file "$WORK/asset.$ext" 2000
    run read_hook "$WORK/asset.$ext"
    [ -z "$output" ]
  done
}

@test "Read: a large binary file is not blocked" {
  head -c 200000 /dev/zero >"$WORK/blob.bin"
  run read_hook "$WORK/blob.bin"
  [ -z "$output" ]
}

@test "Read: a file with few but very long lines is blocked by size" {
  awk 'BEGIN { for (i = 0; i < 10; i++) { s = ""; for (j = 0; j < 800; j++) s = s "abcdefghij"; print s } }' >"$WORK/min.js"
  run read_hook "$WORK/min.js"
  [ "$(printf '%s' "$output" | decision)" = deny ]
}

@test "Read: a missing file is allowed (Claude Code reports it)" {
  run read_hook "$WORK/nope.ts"
  [ -z "$output" ]
}

@test "Read: the threshold can be changed, including the documented aliases" {
  make_file "$WORK/mid.ts" 100
  run read_hook "$WORK/mid.ts"
  [ -z "$output" ]
  SHUNT_MIN_LINES=50 run read_hook "$WORK/mid.ts"
  [ "$(printf '%s' "$output" | decision)" = deny ]
  MIN_LINES=50 run read_hook "$WORK/mid.ts"
  [ "$(printf '%s' "$output" | decision)" = deny ]
  LESSUSAGE_THRESHOLD_LINES=5000 run read_hook "$WORK/src/big.ts"
  [ -z "$output" ]
}

@test "Read: LESSUSAGE_DISABLE=1 turns the hook off" {
  LESSUSAGE_DISABLE=1 run read_hook "$WORK/src/big.ts"
  [ -z "$output" ]
}

@test "Read: not set up -> never blocks; tells the person once" {
  rm -f "$XDG_CONFIG_HOME/lessusage/config"
  run read_hook "$WORK/src/big.ts"
  [ "$(printf '%s' "$output" | decision)" = notice ]
  [[ $output == *"lessusage setup"* ]]
  run read_hook "$WORK/src/big.ts"
  [ -z "$output" ]
}

@test "Read: while paused -> allows, with a one-time notice that gives the reason" {
  . "$REPO/client/plugin/lib/common.sh"
  lu_pause 5 "Your trial has ended."
  run read_hook "$WORK/src/big.ts"
  [ "$(printf '%s' "$output" | decision)" = notice ]
  [[ $output == *"Your trial has ended."* ]]
  run read_hook "$WORK/src/big.ts"
  [ -z "$output" ]
}

@test "Read: an expired pause is cleared and blocking resumes" {
  mkdir -p "$XDG_STATE_HOME/lessusage"
  printf 'until=%s\nreason=old\n' "$(($(date +%s) - 10))" >"$XDG_STATE_HOME/lessusage/paused"
  run read_hook "$WORK/src/big.ts"
  [ "$(printf '%s' "$output" | decision)" = deny ]
  [ ! -e "$XDG_STATE_HOME/lessusage/paused" ]
}

@test "Read: a path that just failed in bulk-read is let through (no loop); others are still blocked" {
  . "$REPO/client/plugin/lib/common.sh"
  lu_bypass_add "$WORK/src/big.ts"
  run read_hook "$WORK/src/big.ts"
  [ -z "$output" ]
  make_file "$WORK/src/other.ts" 900
  run read_hook "$WORK/src/other.ts"
  [ "$(printf '%s' "$output" | decision)" = deny ]
}

@test "Read: malformed input never breaks the agent" {
  run bash -c "printf 'not json' | '$HOOKS/check-file-size'"
  [ "$status" -eq 0 ]
  [ -z "$output" ]
  run bash -c "printf '' | '$HOOKS/check-file-size'"
  [ "$status" -eq 0 ]
  [ -z "$output" ]
}

@test "Read: a path with a quote is quoted safely in the suggested command" {
  make_file "$WORK/it's big.ts" 600
  run read_hook "$WORK/it's big.ts"
  reason="$(printf '%s' "$output" | jq -r .hookSpecificOutput.permissionDecisionReason)"
  cmdline="$(printf '%s\n' "$reason" | grep '^bulk-read ')"
  last="$(printf '%s\n' "$cmdline" | xargs printf '%s\n' | tail -n 1)"
  [ "$last" = "$WORK/it's big.ts" ]
}

# --- Bash ---------------------------------------------------------------

@test "Bash: cat of a large file is blocked; of a small file allowed" {
  run bash_hook "cat src/big.ts"
  [ "$(printf '%s' "$output" | decision)" = deny ]
  run bash_hook "cat src/small.ts"
  [ -z "$output" ]
}

@test "Bash: less, more, nl and an absolute /bin/cat are caught" {
  for c in "less src/big.ts" "more src/big.ts" "nl src/big.ts" "/bin/cat src/big.ts" "FOO=1 cat src/big.ts"; do
    run bash_hook "$c"
    [ "$(printf '%s' "$output" | decision)" = deny ]
  done
}

@test "Bash: head/tail are blocked only above the threshold" {
  for c in "head src/big.ts" "head -n 20 src/big.ts" "tail -50 src/big.ts" "tail -n 350 src/big.ts" "tail -f src/big.ts"; do
    run bash_hook "$c"
    [ -z "$output" ]
  done
  for c in "head -n 500 src/big.ts" "head -500 src/big.ts" "head --lines=900 src/big.ts" "tail -n +1 src/big.ts" "head -c 900000 src/big.ts"; do
    run bash_hook "$c"
    [ "$(printf '%s' "$output" | decision)" = deny ]
  done
}

@test "Bash: sed -n ranges are blocked only above the threshold" {
  run bash_hook "sed -n '1,50p' src/big.ts"
  [ -z "$output" ]
  run bash_hook "sed -n '1,400p' src/big.ts"
  [ "$(printf '%s' "$output" | decision)" = deny ]
  run bash_hook "sed -n '10,\$p' src/big.ts"
  [ "$(printf '%s' "$output" | decision)" = deny ]
  run bash_hook "sed 's/a/b/' src/big.ts"
  [ -z "$output" ]
}

@test "Bash: pipelines, redirections and command lists are left alone" {
  for c in "cat src/big.ts | grep value1" "cat src/big.ts > copy.ts" "cat src/big.ts; echo done" "cat src/big.ts && echo ok" 'echo $(cat src/big.ts)'; do
    run bash_hook "$c"
    [ -z "$output" ]
  done
}

@test "Bash: bulk-read itself and ordinary commands are never blocked" {
  for c in "bulk-read -q 'what?' -p src/big.ts" "ls -la" "npm test" "grep -n value src/big.ts" "wc -l src/big.ts"; do
    run bash_hook "$c"
    [ -z "$output" ]
  done
}

@test "Bash: a quoted path with spaces is understood" {
  make_file "$WORK/my dir/huge.py" 800
  run bash_hook "cat 'my dir/huge.py'"
  [ "$(printf '%s' "$output" | decision)" = deny ]
}

@test "Bash: unbalanced quotes and odd input never break the agent" {
  run bash_hook "cat 'src/big.ts"
  [ "$status" -eq 0 ]
  [ -z "$output" ]
  run bash -c "printf '{}' | '$HOOKS/check-bash-read'"
  [ "$status" -eq 0 ]
  [ -z "$output" ]
}

@test "Bash: a multi-line command is left alone" {
  run bash_hook $'cat src/big.ts\necho hi'
  [ -z "$output" ]
}
