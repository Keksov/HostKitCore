#!/bin/sh
# Installation of a host of the workspace on Linux and macOS (plan linux-macos, LMX2.2; Windows: init-host.bat).
#
#   HostKitCore/scripts/init-host.sh <host server dir>      e.g.  HostKitCore/scripts/init-host.sh Gnauralcity/server
#
# The work is in init-host.ts; this file only finds a Bun of the pinned version (<workspace>/bun-version) to run it:
# one already in the workspace, else that release from GitHub, in a temporary folder removed at the end.
# HK_DRY_RUN=1 prints the plan and changes nothing. Exit codes: 0; 1 -- a step failed; 2 -- nothing could be started.
set -eu

say() { printf '[init-host] %s\n' "$*"; }

here=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd -P)
workspace=$(CDPATH='' cd -- "$here/../.." && pwd -P)

if [ $# -lt 1 ]; then
    say "Usage: init-host.sh <host server dir>"
    exit 2
fi
if [ ! -f "$1/package.json" ]; then
    say "Not a host server directory (no package.json): $1"
    exit 2
fi
pinned=
[ ! -f "$workspace/bun-version" ] || pinned=$(tr -d ' \r\n' < "$workspace/bun-version")
if [ -z "$pinned" ]; then
    say "No pinned Bun version: $workspace/bun-version is missing or empty."
    exit 2
fi

for bun in "$1/bun" "$workspace"/*/server/bun; do
    if [ -x "$bun" ] && [ "$("$bun" --version 2>/dev/null || true)" = "$pinned" ]; then
        exec "$bun" "$here/init-host.ts" "$@"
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
    say "plan: then Bun $pinned in $1/bun and bun install in $1 and its ../ui"
    exit 0
fi
# The same packages and command as in prerequisites.ts, which needs a Bun to run. macOS has both tools.
missing=
for tool in curl unzip; do
    command -v "$tool" >/dev/null 2>&1 || missing="$missing $tool"
done
if [ -n "$missing" ]; then
    say "Setup failed: not installed:$missing. On Ubuntu run this, then this script again:"
    say "  sudo apt update && sudo apt install$missing"
    exit 1
fi

tmp=$(mktemp -d)
trap 'rm -rf -- "$tmp"' EXIT
trap 'exit 1' HUP INT TERM
say "No Bun $pinned in the workspace. Downloading $url"
if ! curl --fail --location --show-error --silent --connect-timeout 30 --speed-limit 1 --speed-time 60 \
    --output "$tmp/bun.zip" "$url" || ! unzip -q "$tmp/bun.zip" -d "$tmp"; then
    say "Setup failed: Bun $pinned was not downloaded."
    exit 1
fi
code=0
"$tmp/$asset/bun" "$here/init-host.ts" "$@" || code=$?
exit "$code"
