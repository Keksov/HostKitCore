#!/bin/sh
# Installation of a host of the workspace on Linux and macOS (plan linux-macos, LMX2.2). Windows: init-host.bat.
#
#   HostKitCore/scripts/init-host.sh <host server dir>      e.g.  HostKitCore/scripts/init-host.sh Gnauralcity/server
#
# The work is in init-host.ts; the Bun to run it comes from run-with-bun.sh.
# HK_DRY_RUN=1 prints the plan and changes nothing. Exit codes: 0; 1 -- a step failed; 2 -- nothing could be started.
set -eu

here=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd -P)

# Checked before a Bun is downloaded.
if [ $# -lt 1 ]; then
    echo "[init-host] Usage: init-host.sh <host server dir>"
    exit 2
fi
if [ ! -f "$1/package.json" ]; then
    echo "[init-host] Not a host server directory (no package.json): $1"
    exit 2
fi
exec "$here/run-with-bun.sh" "$here/init-host.ts" "$@"
