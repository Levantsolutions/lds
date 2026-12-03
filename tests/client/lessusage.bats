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
