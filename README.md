# HostKitCore

Shared shell and build kit for the hosts of the KKMindWave workspace (MindWave and, since GCY2.1,
Gnauralcity). Layering: hosts -> modules (`GnauralCore`, `BodyMonitorCore`) -> HostKitCore. HostKitCore
knows no product: it never imports a host or a module, and the list of hosts lives in the
workspace registry `hosts.json` (workspace root), not here.

It receives what a host gives its modules today, in a generalized form (plan `gnauralcity`,
decisions GCY-D2, GCY-D29, GCY-D17 in `MindWaveCore/docs/gnauralcity/gnauralcity-plan.md`):

- `@panel` and `@tooltip` — the aliases keep their names, only their target moves here
  (step GCY1.3);
- the ws transport with module registration, the module registry and app assembly (routes, panels,
  i18n), the detached-panel page and route (GCY1.4);
- shell services and the bare layout: connection banner, "Bun actions", language (GCY1.5);
- the host UI factory: quasar config and a base tsconfig with one pinned copy of shared libraries
  (GCY1.6);
- the server skeleton: start-up, routing by module, admin endpoints, shutdown chain, HTTP and
  loopback utilities (GCY1.7).

Each part arrives by its own move step, with its tests and its verify steps. Landed so far:

- GCY1.3 — `ui/panel` (`@panel`, with its `panel.*` locales in `ui/panel/locales`) and `ui/tooltip`
  (`@tooltip`). The panel framework names its localStorage keys, bridge channels and detached
  windows from a prefix the HOST gives it — `configurePanelKit({ keyPrefix })` (`ui/panel/panel-kit.ts`)
  before first use; there is no default, an unconfigured call throws (GCY-D22).
- GCY1.4 — behind the `@hostkit` alias (target: `ui/`):
  - `ui/ws/ws.ts` — the ws transport, one per app (`wsService`). It knows no module protocol: a module
    registers, when its plugin is installed, its event handlers (`registerHandler`; dispatch runs them
    in registration order and stops at the first `true`, so the host's plugin install order is the
    dispatch order), the message types that arm the liveness clock (`registerAnsweredTypes`) and the
    type prefixes multicast to subscribers past dispatch (`registerPrefixChannel`). The shell's own
    `ui_echo` liveness echo, reconnect and the `/ws/ui` address stay here.
  - `ui/app/module-registry.ts` — the module contract (`CoreModuleDescriptor`) and `assembleModules`
    (routes, settings tabs, panels in the host's module order); `ui/app/app-messages.ts` —
    `assembleAppMessages` (host, then the shell's captions, then modules). A host's locales must
    carry `app.title` (the product name).
  - `ui/app/PanelHostPage.vue` + `panelHostRoute(panels)` (`ui/app/panel-host-route.ts`) — the
    detached-panel page at `#/panel/<id>`; the host hands it its panels as a route prop.
- GCY1.5 — the shell services and the bare layout (`@hostkit/shell/...`, `ui/shell`):
  - `ui/app/host-keys.ts` — the shell's ONE host setting, the key prefix: `configureHostKeys({ keyPrefix })`
    in the host's first boot file, `hostKey(rest)` builds every name. The panel framework builds its
    names through it (`configurePanelKit` is now a thin entry into the same setting), and so does the
    language key (`<prefix>locale`, `ui/shell/language.ts` — MindWave's stays `mindwave-locale`).
    No default; an unconfigured call throws.
  - `ui/shell/ShellLayout.vue` — the bare layout: `q-layout` (prop `view`) + an optional `header` slot
    (the host's whole `q-header`) + `q-page-container` with `router-view`. It mounts the shell services
    every host gets: the "Bun actions" dialog (`ShellBunActionsDialog.vue`) and the connection-lost
    banner (a Quasar notify on top of the page, `connection-lost-notify.ts`; one watcher of the
    connection state drives both the banner and the page reload after a Bun restart, as before the move).
  - `ui/shell/ShellConnectionIndicator.vue` (Bun connection icon; Ctrl+click opens the dialog through
    `openBunActionsDialog()`, `ui/shell/bun-actions.ts`) and `ui/shell/ShellLanguageSelect.vue`.
  - `ui/shell/admin-api.ts` — the client of `/api/admin/bun-actions` with the built-in actions `build-ui`
    and `restart-bun`. A host adds its own actions with `bunActionExtensions` on `ShellLayout` (key,
    label, "completed" text, function, and the built-in it runs before); MindWave adds `restart-exe`.
  - `ui/shell/locales` — the services' `common.*` and `language.*` captions; `assembleAppMessages`
    merges host, then shell services, then `panel.*`, then modules.
- GCY1.6 — the host UI factory (`ui/factory`, build-time node code; not behind an alias, a host imports
  it by path from its `quasar.config.ts`). A host's config is `export const hostUi: HostUiConfig = {...}`
  (`ui/factory/host-ui.ts`: its ui/ and the HostKitCore dir, boot, css, extras, distDir, its own aliases
  for the bundler and for tsconfig, its modules' third-party libraries `modulePins`, manual chunks,
  default backend port, warn build switch and marker, quasar `framework`) plus
  `export default hostQuasarConfig(hostUi)` (`ui/factory/quasar-config.ts`). The factory adds what every
  host shares: the pin of ONE copy of the shell's packages (`SHELL_PINS` in `ui/factory/pins.ts`: vue,
  pinia, vue-i18n, vue-router, quasar) and of `modulePins`, the shell's aliases `@panel`, `@tooltip`,
  `@hostkit`, the hash router, the es2022 target, the dev proxy of `/api` and `/ws/ui` (PORT, then
  SERVER_PORT, then the host's default), the warn build, the manual chunks.
  - The pin's second half is tsconfig `paths`. A `paths` in an extending tsconfig REPLACES the base's,
    so the whole block is generated into the host: `<host ui>/tsconfig.hostkit.json` (extends
    `ui/factory/tsconfig.base.json` — the shared compiler options), which the host's `tsconfig.json`
    extends, keeping its own include/exclude. Regenerate after changing the pin or the host's aliases:
    `bun ../../HostKitCore/ui/factory/write-host-tsconfig.ts .` from the host's ui/ (the host directory
    is an argument — HostKitCore knows no host). Whether each registered host's file is current is a
    workspace check: `validate-qa.js` (workspace root) renders it for every host of `hosts.json` and
    reddens while it is stale. `ui/factory/factory.test.ts` tests the factory on a host given in the
    test (nothing outside HostKitCore is read): the bundler's aliases and the `paths` send each pinned
    package to the same place.
  - The host excludes `ui/factory/**` from its browser program; the factory is type-checked through its
    test in the host's test program (bun's types — the node environment it runs in).
- GCY1.7 — the server skeleton (`server/`, plain bun code, imported by path from the host's entry point;
  no package of its own):
  - `server/start.ts` — `startHostServer({ port, idleTimeout, publicDir, admin, modules })`: `Bun.serve` on
    127.0.0.1; `fetch` = `/ws/ui` upgrade (socket data `{ kind: "ui", clientIp }`) → the admin endpoints →
    each module's HTTP handler in list order (`null` = not mine) → static files from `publicDir`
    (`server/static.ts`); ws = subscribe to topic `"ui"`, then every module's `open`/`message`/`close`
    (a message reaches EVERY module as text; each filters its own types) — except the shell's liveness
    echo (`ui_echo` with a non-empty `requestId`), which the skeleton answers itself with `ui_echo_ack` to
    the same socket and hands to no module (GCY2.2, `server/ui-echo.ts`); the shutdown chain
    (`server/shutdown.ts`): SIGINT/SIGTERM → each module's `dispose` in list order → `exit(0)`,
    `beforeExit` → dispose without exit, idempotent. Returns the `Bun.Server` (modules publish into it).
  - `server/admin.ts` — `/api/admin/bun-actions` (status, `build-ui`, `restart-bun`, POST with a list; the
    order is build-ui → host actions → restart-bun). A host adds its own actions
    (`AdminBunActionExtension`: body key, route, run, error status) — MindWave's `restart-exe`.
    `restart-bun` re-runs `<bun> run <entry>` detached in the host's directory and exits through the
    shutdown chain; it is blocked under `bun --watch` and under the dev watcher (`server/watch-mode.ts`,
    `HK_DEV_WATCHER=1`).
  - `server/http.ts` (`jsonResponse`, `errorResponse` → `{ error }`, `parseJsonBody` → "Invalid JSON body"),
    `server/loopback.ts` (`ensureLoopbackNoProxy`, `isLoopbackAddress`), `server/port.ts`
    (`resolveServerPort(default)`: `--port=N`, then `PORT`, then the host's default).
  - `server/host-env.ts` (GCY-D38) — `readHostEnv("HK_<NAME>")`: a host's environment under neutral `HK_*`
    names, trimmed, an empty value counts as unset; no old name is read (MindWave's `MW_*` fallbacks were
    retired at GCY6.1, and a `fallback` option throws). `noticeRetiredHostEnv({ MW_X: "HK_X" })` — a host
    declares its retired names: each one that is set prints one `[host-env] … no longer read` line and
    changes nothing. Plain `process.env`, no `Bun.*` — uitest (node) reads its port and sandbox through it too.
  - `server/dev-watch.ts` — the dev watcher (GCY-D30; `bun --watch` on Windows only sees files under the
    process cwd, GCY1.1). The host's `dev` script runs
    `bun <HostKitCore>/server/dev-watch.ts --entry server.ts --default-port <n> [--watch <dir>]…` from its
    server directory. It spawns `<bun> run <entry>` as a plain child (`HK_DEV_WATCHER=1`, stdio
    inherited), watches the entry's import graph (`server/import-graph.ts`: local imports, any repo,
    recomputed on every start; checked against Bun's bundler in its test) plus `.ts` under the `--watch`
    dirs (minus `node_modules`, `var`, `tmp`, `public`, `vendor`, `build`, dot dirs and tests), and on a
    change kills the child's tree by PID (`taskkill /T /F` — engine, BodyMonitor.exe, worker), waits for
    the exit and the port, and starts it again; a child that exits by itself waits for the next change.
    Bun's `fs.watch` on Windows is unreliable (measured on 1.3.11 and 1.3.13: a recursive watch names the
    directory instead of the file; two writes into one directory within ~1 ms deliver one event), so
    every directory is watched non-recursively, an event of ANY name only arms a check 150 ms later, and
    the check compares file signatures (mtime + size) against a snapshot taken when the child started.

- GCY2.1 — what every host's app has the same, and the host's installation (Gnauralcity, the second host,
  is built from these and nothing else of its own but configuration):
  - `ui/app/HostApp.vue` (the root component: `router-view`, the ws transport started on mount) and
    `ui/app/host-store.ts` (the pinia store) — the factory hands them to quasar as its `sourceFiles`
    (`SHELL_SOURCE_FILES` in `ui/factory/host-ui.ts`, relative to the host's ui/), so a host writes no
    `src/App.vue` or `src/stores/index.ts`; the host's router stays quasar's default, `src/router/index.ts`
    (quasar itself requires only `index.html` in the host's ui/);
  - `ui/app/host-router.ts` — `hostRouter(routes)` (hash history, scroll to top: what the host's
    `src/router/index.ts` exports) and `moduleRouteRecords(moduleRoutes)` (the modules' routes as
    vue-router records); `ui/app/host-i18n.ts` — `installHostI18n(app, messages)` (the saved language under
    `<prefix>locale`, else Russian; English as the fallback) for the host's boot file; it returns the app's
    `locale`, which a host changes outside a component through `selectAppLocale` (`ui/shell/language.ts`,
    also used by `ShellLanguageSelect`: changes the language and saves it under the host's key);
  - `scripts/init-host.bat <host server dir>` — the host's installation: bun.exe in its server dir, of
    the one version named in `<workspace>\bun-version` (LMX-D9): its own; else a copy of a neighbour
    host's `<workspace>\<repo>\server\bun.exe` of that version; else that release from GitHub; a `bun.exe` of another version is replaced; then `bun install` in the
    server dir and in `..\ui`. The workspace bootstrap runs it for every host; MindWave's
    `server/init-dev.bat` is a thin wrapper;
  - `scripts/init-host.sh <host server dir>` — the same on Linux x86_64 and macOS arm64 (`server/bun`); the
    rules are in `scripts/init-host.ts`, for Windows too. `HK_DRY_RUN=1` prints the plan;
  - `scripts/run-with-bun.sh <script.ts> [arguments]`, `scripts\run-with-bun.bat` — runs a script with the Bun of `<workspace>/bun-version`: one
    a host has, else that release from GitHub in a temporary folder (Linux and macOS need `curl` and `unzip`). The
    thin entries go through it: `init-host`, the root's `bootstrap.sh` and `win_x64-bootstrap.bat`,
    `GnauralCore\cli\build_x64.bat` and SpectrumCore's worker build (linux-macos, LMX8.3);
  - `scripts/bootstrap.ts` — the stages of the root's `bootstrap.sh` and `win_x64-bootstrap.bat`: system packages, repositories, the hosts
    whose `platforms` in `hosts.json` name this platform, the components' dependencies, the browser of the UI
    tests. The exit code names the stage;
  - `scripts/prerequisites.ts [--stand]` — the system packages Linux (Ubuntu 24.04) and macOS must have, in one
    list: prints what is missing, why it is needed and the ready `apt`/`snap`/`brew` command; installs nothing.
    Exit codes: 0 — all there, 1 — something is missing. `--stand` adds what only the test stands need;
  - `scripts/sync-appcore-launcher.ps1 -ServerDir <host server dir> [-AppCoreBin <path>]` — copies
    AppCore's `AppMain.exe` + `libwebview.dll` into the host's server dir and stamps its `AppCore.ico` into
    the exe (AppCore, `c:\projects\Games\AppCore`, is only read);
  - `templates/app.cfg`, `templates/AppCore.ini` — samples of a host's AppCore launch config and branding
    (placeholders `{{PRODUCT}}`, `{{SERVER_PORT}}`, `{{DEV_PORT}}`), written from MindWave's.

Tests: `bun run test` in this directory, with no path (verify step `hostkit-tests` in
`MindWaveCore/uitest/src/verify-steps.ts`) — the script, not a bare `bun test`: it sets `NO_PROXY` before
the process starts (Bun reads the proxy once, F-0012), and `server/admin-restart.test.ts` fetches from real
servers on loopback. They need `bun install` in `ui/` once (vue, as in `GnauralCore/ui`). The routing is
tested on a fake `Bun.Server`, without HTTP. The server code is type-checked in `MindWaveCore/server`'s program
(its `tsconfig.json` includes `../../HostKitCore/server/**/*.ts`).

## License

GPL-3.0-or-later, see `LICENSE`; the parts of others are listed in `THIRD_PARTY.md`.
