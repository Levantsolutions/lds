#!/usr/bin/env bats
# code-write against a real relay (production handler + mock model) over HTTP.

load helpers

setup_file() { start_mock_relay; }
teardown_file() { stop_mock_relay; }

setup() {
  isolate
  configure
  make_file "$WORK/src/orders.js" 120
}

@test "writes a new file that passed the check, and says what was checked" {
  run --separate-stderr code-write -s "A payments module" -r src/orders.js -t src/payments.js
  [ "$status" -eq 0 ]
  [ -f "$WORK/src/payments.js" ]
  grep -q "export function generated" "$WORK/src/payments.js"
  [[ $output == "Wrote src/payments.js (3 lines), following src/orders.js."* ]]
  [[ $output == *"syntax also checked with node --check"* ]]
  [[ $stderr == *"(estimated). Cost: \$"* ]]
}

@test "creates missing folders for the target" {
  run code-write -s "x" -r src/orders.js -t lib/deep/new/thing.js
  [ "$status" -eq 0 ]
  [ -f "$WORK/lib/deep/new/thing.js" ]
}

@test "never replaces an existing file unless --overwrite" {
  echo "keep me" >"$WORK/src/existing.js"
  run code-write -s "x" -r src/orders.js -t src/existing.js
  [ "$status" -eq 2 ]
  [[ $output == *"already exists"* ]]
  [ "$(cat "$WORK/src/existing.js")" = "keep me" ]
  run code-write -s "x" -r src/orders.js -t src/existing.js --overwrite
  [ "$status" -eq 0 ]
  grep -q generated "$WORK/src/existing.js"
}

@test "a file that fails the automatic check is not saved; the problems are listed" {
  run code-write -s "MOCK_CHECK_FAIL" -r src/orders.js -t src/payments.js
  [ "$status" -eq 3 ]
  [ ! -e "$WORK/src/payments.js" ]
  [[ $output == *"didn't pass its automatic check"* ]]
  [[ $output == *"does not implement the save method"* ]]
  [[ $output == *"Write the file yourself instead."* ]]
}

@test "a file that fails the local syntax check is not saved (JavaScript with export)" {
  run code-write -s "MOCK_BAD_SYNTAX" -r src/orders.js -t src/payments.js
  [ "$status" -eq 3 ]
  [ ! -e "$WORK/src/payments.js" ]
  [[ $output == *"failed a local syntax check"* ]]
  [[ $output == *"payments.js:2"* ]]
  [[ $output != *"__lu_check"* ]]
}

@test "a file that fails the local syntax check is not saved (Python)" {
  run code-write -s "MOCK_BAD_SYNTAX" -r src/orders.js -t tools/report.py
  [ "$status" -eq 3 ]
  [ ! -e "$WORK/tools/report.py" ]
}

@test "--print shows the file without saving it" {
  run --separate-stderr code-write -s "x" -r src/orders.js --print
  [ "$status" -eq 0 ]
  [[ $output == *"export function generated"* ]]
  [ -z "$(ls "$WORK/src" | grep -v orders.js)" ]
}

@test "usage mistakes exit 2 with a plain explanation" {
  run code-write -r src/orders.js -t a.js
  [ "$status" -eq 2 ]
  [[ $output == *"--spec"* ]]
  run code-write -s "x" -t a.js
  [ "$status" -eq 2 ]
  [[ $output == *"--reference"* ]]
  run code-write -s "x" -r src/orders.js
  [ "$status" -eq 2 ]
  [[ $output == *"--target"* ]]
  run code-write -s "x" -r src/missing.js -t a.js
  [ "$status" -eq 2 ]
  mkdir -p "$WORK/adir"
  run code-write -s "x" -r src/orders.js -t adir --overwrite
  [ "$status" -eq 2 ]
  [[ $output == *"is a folder"* ]]
}

@test "--spec-file reads a long spec from a file" {
  printf 'A payments module with save and find.\n' >"$WORK/spec.txt"
  run code-write --spec-file spec.txt -r src/orders.js -t src/payments.js
  [ "$status" -eq 0 ]
}

@test "service problems step aside with exit 3 and save nothing" {
  run code-write -s "MOCK_BUSY" -r src/orders.js -t src/payments.js
  [ "$status" -eq 3 ]
  [ ! -e "$WORK/src/payments.js" ]
  [[ $output == *"Write the file yourself instead."* ]]
}
