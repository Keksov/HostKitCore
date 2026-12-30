// `bun run app` of a host: the program in the system browser. Plan linux-macos, LMX6.9 (LMX-D3). On Windows the usual way
// stays AppCore (app.cfg); this one works there too.
//
//   run-app.ts --default-port <N>        in the host's server folder; the port as everywhere: --port=N, PORT, the default
//
// Builds the UI when there is no build or a source is newer, starts the server, opens the page and stays with the server:
// Ctrl+C or «Exit» in the page stops it. HK_NO_BROWSER=1 only prints the address.
// Exit codes: 1 wrong arguments or the port is taken   2 the UI is not built   otherwise the server's own
import { spawn, spawnSync } from "node:child_process"
import { existsSync, readdirSync, statSync } from "node:fs"
import { connect, createServer } from "node:net"
import { basename, dirname, join, resolve } from "node:path"

import { STOP_ON_EXIT_ENV } from "../server/admin"
import { resolveServerPort } from "../server/port"

const say = (aText: string): void => { console.log(`[app] ${aText}`) }

const SKIPPED_DIRS = new Set(["node_modules", "dist", "public"])
const SOURCE_FILE = /\.(?:ts|vue|js|mjs|json|css|scss|sass|html|svg|png|ico|woff2?)$/u

const newestIn = (aDir: string): number => {
  let newest = 0
  for (const item of readdirSync(aDir, { withFileTypes: true })) {
    if (item.name.startsWith(".") || SKIPPED_DIRS.has(item.name)) continue
    const path = join(aDir, item.name)
    if (item.isDirectory()) newest = Math.max(newest, newestIn(path))
    else if (SOURCE_FILE.test(item.name) && !item.name.includes(".test.")) newest = Math.max(newest, statSync(path).mtimeMs)
  }
  return newest
}

/** What a host's page is built from: its own ui and the ui of the shared repositories; another host's is not in it. */
export const uiSourceDirs = (aWorkspaceDir: string, aHostRepo: string, aHostRepos: readonly string[]): readonly string[] => [
  ...readdirSync(aWorkspaceDir)
    .filter((aRepo) => aRepo === aHostRepo || !aHostRepos.includes(aRepo))
    .map((aRepo) => join(aWorkspaceDir, aRepo, "ui")),
  join(aWorkspaceDir, "SharedPasCore", "ts"),
].filter((aDir) => existsSync(aDir) && existsSync(join(dirname(aDir), ".git")))

/** null -- the build is there and up to date; otherwise why it is not. */
export const staleBuildReason = (aIndexHtml: string, aSourceDirs: readonly string[]): string | null => {
  if (!existsSync(aIndexHtml)) return "no build yet"
  const builtAt = statSync(aIndexHtml).mtimeMs
  const newer = aSourceDirs.find((aDir) => newestIn(aDir) > builtAt)
  return newer === undefined ? null : `${newer} is newer than the build`
}

export const browserCommand = (aPlatform: string, aUrl: string): readonly [string, ...string[]] =>
  aPlatform === "win32" ? ["cmd.exe", "/c", "start", "", aUrl] : [aPlatform === "darwin" ? "open" : "xdg-open", aUrl]

const openBrowser = (aUrl: string): void => {
  if (process.env.HK_NO_BROWSER === "1") return
  const [command, ...args] = browserCommand(process.platform, aUrl)
  const child = spawn(command, args, { stdio: "ignore", detached: process.platform !== "win32", windowsHide: true })
  child.once("error", () => { say(`${command} did not start: open ${aUrl} yourself`) })
  child.unref()
}

const portIsFree = (aPort: number): Promise<boolean> => new Promise((aResolve) => {
  const probe = createServer()
  probe.once("error", () => { aResolve(false) })
  probe.listen(aPort, "127.0.0.1", () => { probe.close(() => { aResolve(true) }) })
})

/** By a bare connection: `fetch` would go to HTTP_PROXY when the machine has one (F-0012). */
const portAnswers = (aPort: number): Promise<boolean> => new Promise((aResolve) => {
  const socket = connect(aPort, "127.0.0.1")
  socket.once("connect", () => { socket.destroy(); aResolve(true) })
  socket.once("error", () => { aResolve(false) })
})

const runApp = async (aServerDir: string, aDefaultPort: number): Promise<number> => {
  const port = resolveServerPort(aDefaultPort)
  const url = `http://localhost:${port}/`
  if (!(await portIsFree(port))) {
    say(`Port ${port} is taken. If it is this program, its page is ${url}; otherwise choose another port: PORT=${port + 100}`)
    return 1
  }
  const workspaceDir = resolve(aServerDir, "..", "..")
  const { hosts } = await Bun.file(join(workspaceDir, "hosts.json")).json() as { hosts: readonly { serverDir: string }[] }
  const reason = staleBuildReason(
    join(aServerDir, "public", "index.html"),
    uiSourceDirs(workspaceDir, basename(dirname(aServerDir)), hosts.map((aHost) => aHost.serverDir.split("/")[0] ?? "")),
  )
  if (reason !== null) {
    say(`Building the UI: ${reason}`)
    const build = spawnSync(process.execPath, ["run", "build"], { cwd: resolve(aServerDir, "..", "ui"), stdio: "inherit", windowsHide: true })
    if (build.status !== 0) {
      say("The UI is not built, see above.")
      return 2
    }
  }

  const server = spawn(process.execPath, ["server.ts", `--port=${port}`], {
    cwd: aServerDir, stdio: "inherit", windowsHide: true, env: { ...process.env, [STOP_ON_EXIT_ENV]: "1" },
  })
  let exitCode: number | null = null
  const exited = new Promise<number>((aResolve) => {
    server.once("error", (aError) => { say(`The server did not start: ${aError.message}`); aResolve(exitCode = 1) })
    server.once("exit", (aCode) => { aResolve(exitCode = aCode ?? 1) })
  })
  // Ctrl+C reaches the server by itself: it is in the same terminal. This process only has to outlive it.
  process.on("SIGINT", () => undefined)
  process.on("SIGTERM", () => { server.kill("SIGTERM") })

  // No deadline: a server that cannot start exits by itself, and a slow one is only slow.
  while (exitCode === null) {
    if (await portAnswers(port)) {
      say(`${url} -- «Exit» in the page or Ctrl+C here stops the program`)
      openBrowser(url)
      break
    }
    await Bun.sleep(200)
  }
  return exited
}

if (import.meta.main) {
  const args = process.argv.slice(2)
  const defaultPort = Number(args[args.indexOf("--default-port") + 1])
  if (!args.includes("--default-port") || !Number.isInteger(defaultPort) || defaultPort <= 0) {
    say("Usage: bun run app (package.json of a host's server folder)")
    process.exitCode = 1
  } else {
    process.exit(await runApp(process.cwd(), defaultPort))
  }
}
