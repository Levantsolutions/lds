#!/usr/bin/env bats
# lessusage setup / doctor / status / resume.

load helpers

setup_file() { start_mock_relay; }
teardown_file() { stop_mock_relay; }

setup() { isolate; }

config_file() { printf '%s' "$XDG_CONFIG_HOME/lessusage/config"; }

@test "setup saves the key in a private file (mode 600)" {
  run bash -c "printf '%s\n' '$TEST_KEY' | lessusage setup"
  [ "$status" -eq 0 ]
  [[ $output == *"Saved."* ]]
  [[ $output != *"$TEST_KEY"* ]]
  grep -qx "api_key=$TEST_KEY" "$(config_file)"
  perms="$(ls -l "$(config_file)" | cut -c1-10)"
  [ "$perms" = "-rw-------" ]
}

@test "setup rejects something that isn't an access key, and saves nothing" {
  run bash -c "printf 'sk-ant-not-ours\n' | lessusage setup"
  [ "$status" -eq 2 ]
  [[ $output == *"doesn't look like a Less Usage access key"* ]]
  [ ! -e "$(config_file)" ]
}

@test "setup keeps an existing endpoint and refuses plain http to another computer" {
  mkdir -p "$XDG_CONFIG_HOME/lessusage"
  printf 'api_key=old\nendpoint=http://127.0.0.1:%s\n' "$LU_TEST_PORT" >"$(config_file)"
  run bash -c "printf '%s\n' '$TEST_KEY' | lessusage setup"
  [ "$status" -eq 0 ]
  grep -qx "endpoint=http://127.0.0.1:$LU_TEST_PORT" "$(config_file)"
  run bash -c "printf '%s\n' '$TEST_KEY' | lessusage setup --endpoint http://example.com"
  [ "$status" -eq 2 ]
}

@test "setup --connect: Allow in the browser saves this computer's key, nothing to paste" {
  export LESSUSAGE_NO_BROWSER=1
  run lessusage setup --connect --endpoint "http://127.0.0.1:$LU_TEST_PORT" </dev/null
  [ "$status" -eq 0 ]
  [[ $output == *"http://127.0.0.1:$LU_TEST_PORT/app/connect.html?code=ABCD-EFGH"* ]]
  [[ $output == *"ABCD-EFGH"* ]]
  [[ $output == *"Connected."* ]]
  [[ $output != *"$TEST_KEY"* ]]
  grep -qx "api_key=$TEST_KEY" "$(config_file)"
  grep -qx "endpoint=http://127.0.0.1:$LU_TEST_PORT" "$(config_file)"
  [ "$(ls -l "$(config_file)" | cut -c1-10)" = "-rw-------" ]
}

@test "setup --connect: Don't allow saves nothing and says how to try again" {
  export LESSUSAGE_NO_BROWSER=1
  run lessusage setup --connect --endpoint "http://127.0.0.1:$LU_TEST_PORT/deny" </dev/null
  [ "$status" -eq 1 ]
  [[ $output == *"Don't allow"* ]]
  [ ! -e "$(config_file)" ]
}

@test "setup --connect: an unreachable service is explained, nothing saved" {
  export LESSUSAGE_NO_BROWSER=1
  run lessusage setup --connect --endpoint "http://127.0.0.1:1" </dev/null
  [ "$status" -eq 1 ]
  [[ $output == *"Couldn't reach Less Usage"* ]]
  [ ! -e "$(config_file)" ]
}

@test "the published one-line installer checks its download, installs, and connects" {
  export LESSUSAGE_NO_BROWSER=1 LESSUSAGE_SKIP_CLAUDE=1
  site="$BATS_TEST_TMPDIR/site"
  (cd "$REPO" && node -e "import('./scripts/build-cli.mjs').then(m => m.buildCli({ outDir: '$site', site: 'http://127.0.0.1:$LU_TEST_PORT' }))")
  # Serve the built files the way the site would, from a throwaway local server.
  python3 -u -m http.server 0 --bind 127.0.0.1 --directory "$site" >"$BATS_TEST_TMPDIR/http.out" 2>&1 &
  pid=$!
  for _ in $(seq 1 50); do
    port="$(sed -n 's/.*port \([0-9]*\).*/\1/p' "$BATS_TEST_TMPDIR/http.out" | head -1)"
    [ -n "$port" ] && break
    sleep 0.1
  done
  sed -i "s#site=\"http://127.0.0.1:$LU_TEST_PORT\"#site=\"http://127.0.0.1:$port\"#" "$site/install.sh"
  run bash -c "curl -fsSL http://127.0.0.1:$port/install.sh | bash"
  kill "$pid"
  [ "$status" -eq 0 ]
  [[ $output == *"Connected."* ]]
  [ -x "$HOME/.local/bin/lessusage" ]
  grep -qx "api_key=$TEST_KEY" "$(config_file)"
  grep -q "LU_DEFAULT_ENDPOINT=\"http://127.0.0.1:$LU_TEST_PORT\"" "$HOME/.lessusage/marketplace/plugin/lib/common.sh"

  # A download that doesn't match its checksum is refused before anything runs.
  printf 'tampered' >>"$site/downloads/lessusage-cli.tar.gz"
  python3 -u -m http.server "$port" --bind 127.0.0.1 --directory "$site" >/dev/null 2>&1 &
  pid=$!
  sleep 0.5
  run bash -c "curl -fsSL http://127.0.0.1:$port/install.sh | bash"
  kill "$pid"
  [ "$status" -eq 1 ]
  [[ $output == *"didn't match its checksum"* ]]
}

@test "the installer refuses a jq download that doesn't match its published checksum" {
  export LESSUSAGE_SKIP_CLAUDE=1 LESSUSAGE_SKIP_CONNECT=1
  mkdir -p "$BATS_TEST_TMPDIR/fakejq"
  for n in jq-linux-amd64 jq-linux-arm64 jq-macos-arm64 jq-macos-amd64; do printf 'not jq' >"$BATS_TEST_TMPDIR/fakejq/$n"; done
  python3 -u -m http.server 0 --bind 127.0.0.1 --directory "$BATS_TEST_TMPDIR/fakejq" >"$BATS_TEST_TMPDIR/jq.out" 2>&1 &
  pid=$!
  for _ in $(seq 1 50); do
    port="$(sed -n 's/.*port \([0-9]*\).*/\1/p' "$BATS_TEST_TMPDIR/jq.out" | head -1)"
    [ -n "$port" ] && break
    sleep 0.1
  done
  # A PATH with everything the installer needs except jq.
  mkdir -p "$BATS_TEST_TMPDIR/nojq"
  for t in bash curl awk sha256sum mkdir rm cp mv chmod ln grep uname cat dirname env printf; do
    for d in /usr/bin /bin; do [ -x "$d/$t" ] && ln -sf "$d/$t" "$BATS_TEST_TMPDIR/nojq/$t" && break; done
  done
  run -1 env PATH="$BATS_TEST_TMPDIR/nojq" LESSUSAGE_JQ_BASE="http://127.0.0.1:$port" bash "$REPO/client/install.sh"
  kill "$pid"
  [ "$status" -eq 1 ]
  [[ $output == *"didn't match its published checksum"* ]]
  [ ! -e "$HOME/.lessusage/bin/jq" ]
}

@test "doctor: all good when set up and reachable" {
  configure
  run lessusage doctor
  [ "$status" -eq 0 ]
  [[ $output == *"Everything looks good."* ]]
}

@test "doctor: explains what to fix when not set up" {
  LESSUSAGE_ENDPOINT="http://127.0.0.1:$LU_TEST_PORT" run lessusage doctor
  [ "$status" -eq 1 ]
  [[ $output == *"[fix]  No access key yet. Run: lessusage setup"* ]]
}

@test "status and resume" {
  run lessusage status
  [[ $output == "Not set up"* ]]
  configure
  run lessusage status
  [[ $output == "Active"* ]]
  . "$REPO/client/plugin/lib/common.sh"
  lu_pause 5 "The AI model is busy right now."
  run lessusage status
  [[ $output == "Paused"* ]]
  [[ $output == *"busy right now"* ]]
  run lessusage resume
  run lessusage status
  [[ $output == "Active"* ]]
}

@test "unknown command exits 2" {
  run lessusage frobnicate
  [ "$status" -eq 2 ]
}
