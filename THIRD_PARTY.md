# Third-party code and libraries

HostKitCore is distributed under the GNU General Public License, version 3 or (at your option) any later version
(`LICENSE`).

There is no code of others in this repository. Fetched or installed for a build:

| What | How it is used | License |
|---|---|---|
| Bun, <https://bun.com> | downloaded by `scripts/init-host.ts`, a separate program that runs the server | MIT; it links JavaScriptCore (LGPL-2) and others, see <https://github.com/oven-sh/bun/blob/main/LICENSE.md> |
| Vue, Pinia, vue-i18n, vue-router, Quasar | given by the host and bundled into its page | MIT |
| AppCore, <https://github.com/Keksov/KKWebViewAppCore> | copied by `scripts/sync-appcore-launcher.ps1`, a separate program that shows the window | MIT |
