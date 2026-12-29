// Installation of a host of the workspace: the Bun of the PINNED version in its server dir, then `bun install` in
// server/ and ui/. Plan linux-macos, LMX2.2 (LMX-D8, LMX-D9): the TypeScript twin of init-host.bat.
//
//   HostKitCore/scripts/init-host.sh <host server dir>       Linux, macOS: the entry (run-with-bun.sh brings a Bun)
//   bun HostKitCore/scripts/init-host.ts <host server dir>   the same, when a Bun is at hand
//
// Windows goes through init-host.bat as before: the Windows mode here is written and tested, not connected.
//
// Where the Bun comes from, in order (the version is the one line of <workspace>/bun-version):
//   the host's own; else a copy of a neighbour host's (<workspace>/<repo>/server/bun); else a copy of the Bun that runs
//   this file (run-with-bun.sh has just downloaded it); else that release from GitHub. A Bun of another version is
//   replaced -- by a rename, after the new one has answered its version, so a failure leaves the old one in place.
//
// HK_DRY_RUN=1 prints the plan and changes nothing. Exit codes, as in init-host.bat: 0; 1 -- a step failed; 2 -- wrong
// arguments, no pinned version, or a platform that is not one of the workspace's.
import { spawnSync } from "node:child_process"
import { chmodSync, copyFileSync, existsSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, posix, resolve, win32 } from "node:path"

/** The workspace's platforms, named as the folders of its binaries (LMX-D2). */
export type HostPlatform = "win64" | "linux-x86_64" | "macos-arm64"

export const hostPlatformOf = (aPlatform: string, aArch: string): HostPlatform | null => {
  if (aPlatform === "win32" && aArch === "x64") return "win64"
  if (aPlatform === "linux" && aArch === "x64") return "linux-x86_64"
  if (aPlatform === "darwin" && aArch === "arm64") return "macos-arm64"
  return null
}

/** The release asset, without `.zip`; the archive holds one folder of the same name. run-with-bun.sh picks by the same rule. */
export const bunAssetName = (aPlatform: HostPlatform, aAvx2: boolean): string => {
  if (aPlatform === "win64") return "bun-windows-x64"
  if (aPlatform === "macos-arm64") return "bun-darwin-aarch64"
  // The plain Linux build is compiled for AVX2 and dies on a CPU (or a VM) without it.
  return aAvx2 ? "bun-linux-x64" : "bun-linux-x64-baseline"
}

export const bunReleaseUrl = (aVersion: string, aAsset: string): string =>
  `https://github.com/oven-sh/bun/releases/download/bun-v${aVersion}/${aAsset}.zip`

export interface BunFile {
  readonly path: string
  /** null -- the file is there and does not run. */
  readonly version: string | null
}

export interface HostInstallFacts {
  readonly platform: HostPlatform
  readonly pinned: string
  readonly serverDir: string
  readonly hasUi: boolean
  readonly own: BunFile | null
  readonly neighbours: readonly BunFile[]
  /** The Bun that runs this file. */
  readonly running: BunFile
  /** Read for Linux only. */
  readonly avx2: boolean
}

export type BunSource =
  | { readonly kind: "own" }
  | { readonly kind: "neighbour"; readonly from: string }
  | { readonly kind: "running"; readonly from: string }
  | { readonly kind: "download"; readonly asset: string; readonly url: string }

export interface HostInstallPlan {
  readonly pinned: string
  readonly bunPath: string
  readonly bunSource: BunSource
  /** What is wrong with the host's own Bun; null -- it stays. */
  readonly replaces: string | null
  readonly installDirs: readonly string[]
  readonly skippedUiDir: string | null
}

/** What will be done, decided before anything is: the dry run prints it, the run follows it. */
export const hostInstallPlan = (aFacts: HostInstallFacts): HostInstallPlan => {
  const path = aFacts.platform === "win64" ? win32 : posix
  const uiDir = path.join(aFacts.serverDir, "..", "ui")
  const plan = {
    pinned: aFacts.pinned,
    bunPath: path.join(aFacts.serverDir, aFacts.platform === "win64" ? "bun.exe" : "bun"),
    installDirs: aFacts.hasUi ? [aFacts.serverDir, uiDir] : [aFacts.serverDir],
    skippedUiDir: aFacts.hasUi ? null : uiDir,
  }
  if (aFacts.own?.version === aFacts.pinned) return { ...plan, bunSource: { kind: "own" }, replaces: null }

  const replaces = aFacts.own === null ? "missing" : aFacts.own.version === null ? "does not run" : `is ${aFacts.own.version}`
  const neighbour = aFacts.neighbours.find((aBun) => aBun.version === aFacts.pinned)
  if (neighbour !== undefined) return { ...plan, replaces, bunSource: { kind: "neighbour", from: neighbour.path } }
  if (aFacts.running.version === aFacts.pinned) return { ...plan, replaces, bunSource: { kind: "running", from: aFacts.running.path } }
  const asset = bunAssetName(aFacts.platform, aFacts.avx2)
  return { ...plan, replaces, bunSource: { kind: "download", asset, url: bunReleaseUrl(aFacts.pinned, asset) } }
}

export const describePlan = (aPlan: HostInstallPlan): readonly string[] => {
  const source = aPlan.bunSource
  const from =
    source.kind === "own" ? "stays"
    : source.kind === "neighbour" ? `copy of a neighbour host's: ${source.from}`
    : source.kind === "running" ? `copy of the running one: ${source.from}`
    : `download: ${source.url}`
  return [
    `Bun ${aPlan.pinned} in ${aPlan.bunPath}: ${aPlan.replaces === null ? "" : `the present one ${aPlan.replaces}; `}${from}`,
    ...aPlan.installDirs.map((aDir) => `bun install in ${aDir}`),
    ...(aPlan.skippedUiDir === null ? [] : [`no bun install in ${aPlan.skippedUiDir}: no package.json there`]),
  ]
}

const say = (aText: string): void => { console.log(`[init-host] ${aText}`) }

export const readBunVersion = (aPath: string): string | null => {
  const run = spawnSync(aPath, ["--version"], { encoding: "utf8", timeout: 60_000, windowsHide: true })
  const version = run.status === 0 ? run.stdout.trim() : ""
  return version === "" ? null : version
}

const readBun = (aPath: string): BunFile | null => (existsSync(aPath) ? { path: aPath, version: readBunVersion(aPath) } : null)

const cpuHasAvx2 = (aPlatform: HostPlatform): boolean =>
  aPlatform !== "linux-x86_64" || /\bavx2\b/u.test(readFileSync("/proc/cpuinfo", "utf8"))

const collectFacts = (aPlatform: HostPlatform, aPinned: string, aServerDir: string, aWorkspaceDir: string): HostInstallFacts => {
  const bunName = aPlatform === "win64" ? "bun.exe" : "bun"
  const ownPath = join(aServerDir, bunName)
  return {
    platform: aPlatform,
    pinned: aPinned,
    serverDir: aServerDir,
    hasUi: existsSync(join(aServerDir, "..", "ui", "package.json")),
    own: readBun(ownPath),
    neighbours: readdirSync(aWorkspaceDir)
      .map((aRepo) => join(aWorkspaceDir, aRepo, "server", bunName))
      .filter((aPath) => aPath !== ownPath)
      .map(readBun)
      .filter((aBun) => aBun !== null),
    running: { path: process.execPath, version: Bun.version },
    avx2: cpuHasAvx2(aPlatform),
  }
}

/** Runs a command with its output on the console; a failure is an error that names it. */
const must = (aCommand: string, aArgs: readonly string[], aCwd?: string): void => {
  const run = spawnSync(aCommand, aArgs, { cwd: aCwd, stdio: "inherit", windowsHide: true })
  if (run.error !== undefined) throw new Error(`${aCommand} did not start: ${run.error.message}`)
  if (run.status !== 0) throw new Error(`${aCommand} ${aArgs[0] ?? ""} failed: ${run.signal ?? `exit code ${run.status}`}`)
}

const downloadBun = (aUrl: string, aAsset: string, aDir: string, aPlatform: HostPlatform): string => {
  const windows = aPlatform === "win64"
  const system32 = join(process.env.SystemRoot ?? "C:\\Windows", "System32")
  const archive = join(aDir, "bun.zip")
  // curl gives up when nothing has arrived for a minute; a slow download is not a failure.
  must(windows ? join(system32, "curl.exe") : "curl",
    ["--fail", "--location", "--show-error", "--silent", "--connect-timeout", "30", "--speed-limit", "1", "--speed-time", "60", "--output", archive, aUrl])
  if (windows) must(join(system32, "tar.exe"), ["-xf", archive, "-C", aDir])
  else must("unzip", ["-q", archive, "-d", aDir])
  return join(aDir, aAsset, windows ? "bun.exe" : "bun")
}

/** Puts aSource in place of aTarget; the present file is touched last. */
const placeBun = (aSource: string, aTarget: string, aPinned: string): void => {
  const fresh = `${aTarget}.new-${process.pid}${aTarget.endsWith(".exe") ? ".exe" : ""}`
  try {
    copyFileSync(aSource, fresh)
    chmodSync(fresh, 0o755)
    const version = readBunVersion(fresh)
    if (version !== aPinned) throw new Error(`the new Bun answers version ${version ?? "nothing"}, expected ${aPinned}`)
    try {
      renameSync(fresh, aTarget)
    } catch (error) {
      throw new Error(`cannot replace ${aTarget} -- a running host may hold it, stop it first (${error instanceof Error ? error.message : String(error)})`)
    }
  } finally {
    rmSync(fresh, { force: true })
  }
}

const follow = (aPlan: HostInstallPlan, aPlatform: HostPlatform): void => {
  const source = aPlan.bunSource
  if (source.kind === "download") {
    const dir = mkdtempSync(join(tmpdir(), "hostkit-bun-"))
    try {
      placeBun(downloadBun(source.url, source.asset, dir, aPlatform), aPlan.bunPath, aPlan.pinned)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  } else if (source.kind !== "own") {
    placeBun(source.from, aPlan.bunPath, aPlan.pinned)
  }
  for (const dir of aPlan.installDirs) {
    say(`bun install in ${dir}`)
    must(aPlan.bunPath, ["install"], dir)
  }
}

export const initHost = (aServerDirArgument: string | undefined, aWorkspaceDir: string, aDryRun: boolean): number => {
  if (aServerDirArgument === undefined || aServerDirArgument === "") {
    say("Usage: init-host <host server dir>")
    return 2
  }
  const serverDir = resolve(aServerDirArgument)
  if (!existsSync(join(serverDir, "package.json"))) {
    say(`Not a host server directory (no package.json): ${serverDir}`)
    return 2
  }
  const versionFile = join(aWorkspaceDir, "bun-version")
  const pinned = existsSync(versionFile) ? readFileSync(versionFile, "utf8").trim() : ""
  if (pinned === "") {
    say(`No pinned Bun version: ${versionFile} is missing or empty.`)
    return 2
  }
  const platform = hostPlatformOf(process.platform, process.arch)
  if (platform === null) {
    say(`Unsupported platform: ${process.platform} ${process.arch}. The workspace runs on Windows x64, Linux x64 and macOS arm64.`)
    return 2
  }
  try {
    const plan = hostInstallPlan(collectFacts(platform, pinned, serverDir, aWorkspaceDir))
    for (const line of describePlan(plan)) say(`plan: ${line}`)
    if (aDryRun) return 0
    follow(plan, platform)
  } catch (error) {
    say(`Setup failed: ${error instanceof Error ? error.message : String(error)}`)
    return 1
  }
  say(`Done: Bun ${pinned}, ${serverDir}`)
  return 0
}

if (import.meta.main) process.exitCode = initHost(process.argv[2], resolve(import.meta.dir, "..", ".."), process.env.HK_DRY_RUN === "1")
