#!/usr/bin/env bash
# The agent archive must stage on the data dir's filesystem, never in TMPDIR:
# a node whose TMPDIR is a small or unwritable tmpfs would otherwise fail.
set -euo pipefail

repo_root=$(cd "$(dirname "$0")/../.." && pwd)
installer=${INSTALLER_UNDER_TEST:-"$repo_root/install-agent.sh"}
test_dir=$(mktemp -d)
trap 'rm -rf -- "$test_dir"' EXIT

# Fake release archive in the real layout, including the panel binary that the
# agent install extracts but never uses.
mkdir -p "$test_dir/payload/x-ui/bin"
printf '#!/bin/sh\n' > "$test_dir/payload/x-ui/xui-agent"
printf '#!/bin/sh\n' > "$test_dir/payload/x-ui/bin/xray-linux-amd64"
echo geoip   > "$test_dir/payload/x-ui/bin/geoip.dat"
echo geosite > "$test_dir/payload/x-ui/bin/geosite.dat"
echo panel   > "$test_dir/payload/x-ui/x-ui"
tar -czf "$test_dir/release.tar.gz" -C "$test_dir/payload" x-ui
export FAKE_TARBALL="$test_dir/release.tar.gz"

# TMPDIR the installer must not stage into: a plain file, so an installer that
# still creates its work dir here aborts (ENOTDIR) instead of falling back.
export TMPDIR="$test_dir/not-a-dir"
: > "$TMPDIR"

mkdir -p "$test_dir/data" "$test_dir/agent" "$test_dir/stub"
data_dir=$(realpath "$test_dir/data")
agent_bin="$test_dir/agent/xui-agent"
service_file="$test_dir/agent/x-ui-agent.service"

# Stub curl + systemctl so the test never reaches GitHub or talks to systemd.
cat > "$test_dir/stub/curl" <<'STUB'
#!/usr/bin/env bash
out=""; url=""; prev=""
for a in "$@"; do
    [[ "$prev" == "-o" ]] && out="$a"
    [[ "$a" == http* ]] && url="$a"
    prev="$a"
done
[[ -n "$out" ]] || for a in "$@"; do case "$a" in -o*) out="${a#-o}";; esac; done
if [[ "$url" == *.sha256 ]]; then
    sha256sum "$FAKE_TARBALL" | awk '{print $1}' > "$out"
else
    cp "$FAKE_TARBALL" "$out"
fi
printf '200'
STUB
cat > "$test_dir/stub/systemctl" <<'STUB'
#!/usr/bin/env bash
exit 0
STUB
chmod +x "$test_dir/stub/curl" "$test_dir/stub/systemctl"

status=0
PATH="$test_dir/stub:$PATH" XUI_AGENT_BIN="$agent_bin" XUI_AGENT_SERVICE="$service_file" \
    bash "$installer" --server 'http://panel.test:2053' --token tok \
    --data-dir "$data_dir" --repo stub/repo --tag stub \
    > "$test_dir/run.log" 2>&1 || status=$?

passed=0; failed=0
assert() {
    local name=$1; shift
    if ( "$@" ); then printf 'PASS %s\n' "$name"; passed=$((passed + 1));
    else printf 'FAIL %s\n' "$name" >&2; failed=$((failed + 1)); fi
}

assert 'install exits cleanly'             test "$status" -eq 0
assert 'agent binary installed'            test -x "$agent_bin"
assert 'xray core installed'               test -x "$data_dir/bin/xray"
assert 'geoip data installed'              test -f "$data_dir/bin/geoip.dat"
assert 'geosite data installed'            test -f "$data_dir/bin/geosite.dat"
assert 'config.json is owner-only'         test "$(stat -c '%a' "$data_dir/config.json")" = 600
assert 'config records the data dir'       grep -Fq "\"dataDir\": \"$data_dir\"" "$data_dir/config.json"
assert 'service unit written'              test -s "$service_file"
assert 'staging dir removed after install' test -z "$(ls -Ad "$data_dir"/.xui-agent-install.* 2>/dev/null)"

printf '%s passed, %s failed\n' "$passed" "$failed"
[[ "$failed" -eq 0 ]]