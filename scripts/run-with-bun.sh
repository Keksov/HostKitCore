#!/bin/sh
# Runs a script of the workspace with a Bun of the pinned version (<workspace>/bun-version) on Linux and macOS: one that
# a host already has, else that release from GitHub, in a temporary folder removed at the end. Plan linux-macos, LMX2.4.
#
#   HostKitCore/scripts/run-with-bun.sh <script.ts> [arguments]
#
# The entries are init-host.sh and the root's bootstrap.sh. HK_DRY_RUN=1: with no Bun at hand the download is only
# named, and the script does not run. Exit codes: the script's; 1 -- no Bun was got; 2 -- nothing could be started.
set -eu

say() { printf '[run-with-bun] %s\n' "$*"; }

workspace=$(CDPATH='' cd -- "$(dirname -- "$0")/../.." && pwd -P)

if [ $# -lt 1 ]; then
    say "Usage: run-with-bun.sh <script.ts> [arguments]"
    exit 2
fi
pinned=
[ ! -f "$workspace/bun-version" ] || pinned=$(tr -d ' \r\n' < "$workspace/bun-version")
if [ -z "$pinned" ]; then
    say "No pinned Bun version: $workspace/bun-version is missing or empty."
    exit 2
fi

for bun in "$workspace"/*/server/bun; do
    if [ -x "$bun" ] && [ "$("$bun" --version 2>/dev/null || true)" = "$pinned" ]; then
        exec "$bun" "$@"
    fi
done

# The same choice as bunAssetName in init-host.ts.
case "$(uname -s) $(uname -m)" in
    "Linux x86_64")
        asset=bun-linux-x64
        grep -qw avx2 /proc/cpuinfo || asset=bun-linux-x64-baseline ;;
    "Darwin arm64") asset=bun-darwin-aarch64 ;;
    *)
        say "Unsupported platform: $(uname -s) $(uname -m). This script serves Linux x86_64 and macOS arm64."
        exit 2 ;;
esac
url="https://github.com/oven-sh/bun/releases/download/bun-v$pinned/$asset.zip"

if [ "${HK_DRY_RUN:-}" = 1 ]; then
    say "plan: no Bun $pinned in the workspace; download: $url"
    say "plan: then run with it: $*"
    exit 0
fi
# The same packages and command as in prerequisites.ts, which needs a Bun to run. macOS has both tools.
missing=
for tool in curl unzip; do
    command -v "$tool" >/dev/null 2>&1 || missing="$missing $tool"
done
if [ -n "$missing" ]; then
    say "Not installed:$missing. On Ubuntu run this, then the same script again:"
    say "  sudo apt update && sudo apt install$missing"
    exit 1
fi

tmp=$(mktemp -d)
trap 'rm -rf -- "$tmp"' EXIT
trap 'exit 1' HUP INT TERM
say "No Bun $pinned in the workspace. Downloading $url"
if ! curl --fail --location --show-error --silent --connect-timeout 30 --speed-limit 1 --speed-time 60 \
    --output "$tmp/bun.zip" "$url" || ! unzip -q "$tmp/bun.zip" -d "$tmp"; then
    say "Bun $pinned was not downloaded."
    exit 1
fi
code=0
"$tmp/$asset/bun" "$@" || code=$?
exit "$code"
