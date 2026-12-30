// Prepares the workspace: the repositories and everything the hosts, the components and the UI tests depend on.
// Plan linux-macos, LMX2.4 (Linux and macOS) and LMX8.1 (Windows), LMX-D8.
//
//   ./bootstrap.sh                      Linux and macOS: the entry at the workspace root (it brings the Bun that runs this file)
//   win_x64-bootstrap.bat [--fpc-source | --fpc-any] [--skip-build]      Windows: the same; what only Windows has (the FPC
//                                       archive, the headset's libraries, BodyMonitor) stays in its own .bat and .ps1
//
// A second run repeats nothing that is in place. HK_DRY_RUN=1 prints the plan and changes nothing.
// A failed stage always gives a non-zero exit code:
//   1 wrong arguments      2 a system package is missing, or not the workspace's platform      3 repositories
//   5 MindWave's runtime libraries      7 BodyMonitorCore      9 SimpleBLE
//   4 the FPC toolchain    13 hosts.json          6 a host        11 GnauralCore      12 HostKitCore      14 uitest
//   15 dependencies of a host of another platform              16 the browser of the UI tests
//   8 the sound engine and the generators of the examples
import { spawnSync } from "node:child_process"
import { existsSync, readFileSync } from "node:fs"
import { join, resolve } from "node:path"
import { hostPlatformOf, initHost, type HostPlatform } from "./init-host.ts"
import { checkPrerequisites } from "./prerequisites.ts"

export interface RepoEntry {
  readonly name: string
  readonly url: string
  readonly branch: string
}

/** The part of a hosts.json entry this script reads; the whole of it is checked by validate-qa.js. */
export interface BootstrapHost {
  readonly id: string
  readonly uiDir: string
  readonly serverDir: string
  readonly platforms: readonly string[]
}

/** workspace-repos.txt: name, address, branch; "#" starts a comment line. */
export const parseRepos = (aText: string): readonly RepoEntry[] => {
  const repos = aText.split(/\r?\n/u).map((aLine) => aLine.trim()).filter((aLine) => aLine !== "" && !aLine.startsWith("#"))
    .map((aLine) => {
      const [name = "", url = "", branch = ""] = aLine.split(/\s+/u)
      if (branch === "") throw new Error(`workspace-repos.txt: a name, an address and a branch are expected: ${aLine}`)
      return { name, url, branch }
    })
  if (repos.length === 0) throw new Error("workspace-repos.txt names no repository")
  return repos
}

export const parseHosts = (aText: string): readonly BootstrapHost[] => {
  let registry: { hosts?: unknown } | null
  try {
    registry = JSON.parse(aText) as typeof registry
  } catch (error) {
    throw new Error(`hosts.json is not valid JSON: ${error instanceof Error ? error.message : String(error)}`)
  }
  const hosts = registry?.hosts
  if (!Array.isArray(hosts) || hosts.length === 0) throw new Error("hosts.json lists no host")
  return hosts.map((aHost: Partial<BootstrapHost> | null) => {
    const { id, uiDir, serverDir, platforms } = aHost ?? {}
    if (typeof id !== "string" || typeof uiDir !== "string" || typeof serverDir !== "string" || !Array.isArray(platforms)) {
      throw new Error("hosts.json: a host needs id, uiDir, serverDir and platforms")
    }
    return { id, uiDir, serverDir, platforms }
  })
}

interface StepBase {
  /** The line of the summary the step belongs to. */
  readonly stage: string
  readonly exitCode: number
}
export type BootstrapStep = StepBase & (
  | { readonly kind: "clone"; readonly repo: RepoEntry }
  /** The compiler of the workspace; VendorsCore's own script knows where it comes from. */
  | { readonly kind: "toolchain"; readonly script: string }
  /** A product of the workspace, built by the script of its own repository; it is rebuilt each time, for that takes seconds. */
  | { readonly kind: "build"; readonly script: string }
  /** Bun into the server dir and `bun install` in server and ui: init-host.ts. */
  | { readonly kind: "host"; readonly serverDir: string }
  | { readonly kind: "install"; readonly dir: string }
  | { readonly kind: "browser"; readonly dir: string }
  /** Windows only: a script of a repository. With `followUp` a failure is a warning that names what to do by hand. */
  | { readonly kind: "script"; readonly script: string; readonly args?: readonly string[]; readonly fallback?: string; readonly followUp?: string }
)

export interface WindowsOptions {
  /** Where the compiler comes from: the published archive, an hour or two of building, or the first and then the second. */
  readonly fpc: "release" | "source" | "any"
  readonly skipBuild: boolean
}
const WINDOWS_DEFAULTS: WindowsOptions = { fpc: "release", skipBuild: false }

export const parseWindowsArgs = (aArgs: readonly string[]): WindowsOptions | null => {
  const known = ["--fpc-source", "--fpc-any", "--skip-build"]
  const source = aArgs.includes("--fpc-source")
  const any = aArgs.includes("--fpc-any")
  if (aArgs.some((aArg) => !known.includes(aArg)) || (source && any)) return null
  return { fpc: source ? "source" : any ? "any" : "release", skipBuild: aArgs.includes("--skip-build") }
}

/** What is installed besides the hosts: the components' own dependencies and the UI tests. */
const COMPONENTS = [
  { stage: "GnauralCore", exitCode: 11, dir: "GnauralCore/server" },
  { stage: "GnauralCore", exitCode: 11, dir: "GnauralCore/ui" },
  { stage: "HostKitCore", exitCode: 12, dir: "HostKitCore/ui" },
  { stage: "uitest", exitCode: 14, dir: "MindWaveCore/uitest" },
] as const

const SPECTRUM_WORKER = "SpectrumCore/build/win64/SpectrumCoreFftwWorkerProbe.exe"

const windowsPlan = (aHosts: readonly BootstrapHost[], aIsPresent: (aPath: string) => boolean, aOptions: WindowsOptions): readonly BootstrapStep[] => {
  const fpcDir = "VendorsCore/fpc/scripts/win_x64"
  const appCore = "HostKitCore/scripts/sync-appcore-launcher.ps1"
  const bundle = "SpectrumCore/scripts/bundle-worker.ts"
  return [
    {
      kind: "script", stage: "FPC toolchain", exitCode: 4,
      script: `${fpcDir}/${aOptions.fpc === "source" ? "fpc_main_build.bat" : "fpc_release_setup.bat"}`,
      ...(aOptions.fpc === "any" ? { fallback: `${fpcDir}/fpc_main_build.bat` } : {}),
    },
    { kind: "script", stage: "SimpleBLE", exitCode: 9, script: "VendorsCore/SimpleBLE/win_x64/libsimpleble_download.bat" },
    { kind: "script", stage: "MindWave runtime", exitCode: 5, script: "VendorsCore/MindWave/scripts/win_sdk_download.bat" },
    {
      kind: "script", stage: "NeuroSky sources", exitCode: 0, script: "BodyMonitorCore/scripts/setup-neurosky-sdk.ps1",
      followUp: "run it with -SdkRoot \"<path to Windows Developer Tools 3.2>\"",
    },
    // The order of hosts.json: the first host's Bun is what the others copy and what the components are installed with.
    ...aHosts.map((aHost): BootstrapStep => ({ kind: "host", stage: `host ${aHost.id}`, exitCode: 6, serverDir: aHost.serverDir })),
    ...COMPONENTS.map((aComponent): BootstrapStep => ({ kind: "install", ...aComponent })),
    // AppCore is not a repository of the workspace; what a host already has is not replaced.
    ...aHosts.map((aHost): BootstrapStep => ({
      kind: "script", stage: `AppCore launcher of ${aHost.id}`, exitCode: 0, script: appCore, args: ["-ServerDir", aHost.serverDir, "-MissingOnly"],
      followUp: "build AppCore, or run it with -AppCoreBin \"<AppCore build\\win_x64\\bin>\"",
    })),
    // The worker itself is not built here: that takes MSYS2 and CMake.
    ...(aIsPresent(SPECTRUM_WORKER)
      ? [{ kind: "script", stage: "spectrum worker", exitCode: 0, script: bundle, followUp: "stop the running hosts and run it again" } as const]
      : []),
    ...(aOptions.skipBuild ? [] : [
      { kind: "script", stage: "BodyMonitorCore", exitCode: 7, script: "BodyMonitorCore/cli/build_x64.bat" },
      { kind: "build", stage: "sound engine", exitCode: 8, script: "GnauralCore/cli/build.ts" },
    ] as const),
  ]
}

/** Everything after the system packages, in order. `aIsPresent` answers for a path from the workspace root. */
export const bootstrapPlan = (
  aPlatform: HostPlatform,
  aRepos: readonly RepoEntry[],
  aIsPresent: (aRepo: string) => boolean,
  aHosts: readonly BootstrapHost[],
  aWindows: WindowsOptions = WINDOWS_DEFAULTS,
): readonly BootstrapStep[] => {
  const runsHere = (aHost: BootstrapHost): boolean => aHost.platforms.includes(aPlatform)
  const clones = aRepos.filter((aRepo) => !aIsPresent(aRepo.name))
    .map((aRepo): BootstrapStep => ({ kind: "clone", stage: "repositories", exitCode: 3, repo: aRepo }))
  if (aPlatform === "win64") return [...clones, ...windowsPlan(aHosts.filter(runsHere), aIsPresent, aWindows)]
  return [
    ...clones,
    { kind: "toolchain", stage: "FPC toolchain", exitCode: 4, script: "VendorsCore/fpc/scripts/fpc-install.ts" },
    { kind: "build", stage: "sound engine", exitCode: 8, script: "GnauralCore/cli/build.ts" },
    { kind: "build", stage: "spectrum worker", exitCode: 17, script: "SpectrumCore/scripts/build-spectrum.ts" },
    ...aHosts.filter(runsHere)
      .map((aHost): BootstrapStep => ({ kind: "host", stage: `host ${aHost.id}`, exitCode: 6, serverDir: aHost.serverDir })),
    ...COMPONENTS.map((aComponent): BootstrapStep => ({ kind: "install", ...aComponent })),
    // A host that does not run here is not installed (no Bun, no build), but the type check of every server/ is one
    // program that lives in MindWave's and takes its compiler and its libraries from there.
    ...aHosts.filter((aHost) => !runsHere(aHost))
      .flatMap((aHost) => [aHost.serverDir, aHost.uiDir].map((aDir): BootstrapStep => (
        { kind: "install", stage: `types of ${aHost.id} (it does not run on ${aPlatform})`, exitCode: 15, dir: aDir }))),
    { kind: "browser", stage: "browser of the UI tests", exitCode: 16, dir: "MindWaveCore/uitest" },
  ]
}

export const describeStep = (aStep: BootstrapStep): string => {
  switch (aStep.kind) {
    case "clone": return `git clone --branch ${aStep.repo.branch} ${aStep.repo.url} ${aStep.repo.name}`
    case "toolchain":
    case "build": return `${aStep.stage}: ${aStep.script}`
    case "host": return `${aStep.stage}: init-host ${aStep.serverDir}`
    case "install": return `bun install in ${aStep.dir}`
    case "script": return [`${aStep.stage}: ${aStep.script}`, ...(aStep.args ?? []), ...(aStep.fallback === undefined ? [] : [`(then ${aStep.fallback})`])].join(" ")
    case "browser": return "playwright install chromium (kept in the user's cache folder, outside the workspace)"
  }
}

const say = (aText: string): void => { console.log(`[bootstrap] ${aText}`) }

const run = (aCommand: string, aArgs: readonly string[], aCwd: string, aEnv: Readonly<Record<string, string>> = {}): string | null => {
  const env: NodeJS.ProcessEnv = { ...process.env, ...aEnv }
  // Inherited from PowerShell 7 it breaks the modules of the Windows PowerShell our scripts are run by.
  if (process.platform === "win32") for (const name of Object.keys(env)) if (name.toLowerCase() === "psmodulepath") delete env[name]
  const result = spawnSync(aCommand, aArgs, { cwd: aCwd, stdio: "inherit", windowsHide: true, env })
  if (result.error !== undefined) return `${aCommand} did not start: ${result.error.message}`
  return result.status === 0 ? null : `${aCommand} ${aArgs[0] ?? ""}: ${result.signal ?? `exit code ${result.status}`}`
}

const runScript = (aScript: string, aArgs: readonly string[], aWorkspaceDir: string): string | null => {
  const path = join(aWorkspaceDir, aScript)
  if (!existsSync(path)) return `${aScript} was not found`
  const problem = aScript.endsWith(".ts") ? run(process.execPath, [path, ...aArgs], aWorkspaceDir)
    : aScript.endsWith(".ps1") ? run("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", path, ...aArgs], aWorkspaceDir)
    : run("cmd.exe", ["/d", "/c", "call", path, ...aArgs], aWorkspaceDir)
  return problem === null ? null : `${aScript}: ${problem.replace(/^.*: /u, "")}`
}

/** null -- done; otherwise what went wrong. */
const follow = (aStep: BootstrapStep, aWorkspaceDir: string, aBun: string): string | null => {
  switch (aStep.kind) {
    case "clone":
      return run("git", ["clone", "--branch", aStep.repo.branch, aStep.repo.url, aStep.repo.name], aWorkspaceDir)
    case "toolchain":
    case "build":
      // With the running Bun: no host has its own yet.
      return run(process.execPath, [aStep.script], aWorkspaceDir)
    case "host": {
      const code = initHost(join(aWorkspaceDir, aStep.serverDir), aWorkspaceDir, false)
      return code === 0 ? null : `init-host ${aStep.serverDir}: exit code ${code}`
    }
    case "install":
      // The browser has its own step: no package may bring one behind its back.
      return run(aBun, ["install"], join(aWorkspaceDir, aStep.dir), { PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD: "1" })
    case "script": {
      const problem = runScript(aStep.script, aStep.args ?? [], aWorkspaceDir)
      if (problem === null || aStep.fallback === undefined) return problem
      say(`${problem}. Going on with ${aStep.fallback}: this may take 1-2 hours.`)
      return runScript(aStep.fallback, [], aWorkspaceDir)
    }
    case "browser":
      // Under node, as the UI tests themselves: Playwright is not made for Bun.
      return run("node", [join("node_modules", "playwright", "cli.js"), "install", "chromium"], join(aWorkspaceDir, aStep.dir))
  }
}

export const bootstrap = (aArgs: readonly string[], aWorkspaceDir: string, aDryRun: boolean): number => {
  const platform = hostPlatformOf(process.platform, process.arch)
  const windows = platform === "win64" ? parseWindowsArgs(aArgs) : null
  if (platform === "win64" ? windows === null : aArgs.length > 0) {
    say(`Wrong arguments: ${aArgs.join(" ")}. Usage: ${platform === "win64" ? "win_x64-bootstrap.bat [--fpc-source | --fpc-any] [--skip-build]" : "./bootstrap.sh"}`)
    return 1
  }
  // First, because it takes a second and what it finds must be mended before anything else can end well.
  if (checkPrerequisites(false) !== 0 && !aDryRun) return 2
  if (platform === null) return 2

  let repos: readonly RepoEntry[]
  let hosts: readonly BootstrapHost[]
  try {
    repos = parseRepos(readFileSync(join(aWorkspaceDir, "workspace-repos.txt"), "utf8"))
  } catch (error) {
    say(`Failed: ${error instanceof Error ? error.message : String(error)}`)
    return 3
  }
  try {
    hosts = parseHosts(readFileSync(join(aWorkspaceDir, "hosts.json"), "utf8"))
    if (!hosts.some((aHost) => aHost.platforms.includes(platform))) throw new Error(`hosts.json: no host runs on ${platform}`)
  } catch (error) {
    say(`Failed: ${error instanceof Error ? error.message : String(error)}`)
    return 13
  }

  const steps = bootstrapPlan(platform, repos, (aPath) => existsSync(join(aWorkspaceDir, aPath)), hosts, windows ?? WINDOWS_DEFAULTS)
  if (aDryRun) {
    for (const step of steps) say(`plan: ${describeStep(step)}`)
    return 0
  }
  const bun = join(aWorkspaceDir, hosts.find((aHost) => aHost.platforms.includes(platform))?.serverDir ?? "", platform === "win64" ? "bun.exe" : "bun")
  const done = new Set<string>()
  const warnings: string[] = []
  for (const step of steps) {
    say(describeStep(step))
    const problem = follow(step, aWorkspaceDir, bun)
    if (problem !== null && step.kind === "script" && step.followUp !== undefined) {
      warnings.push(`${step.stage} -- ${problem}; ${step.followUp}`)
      continue
    }
    if (problem !== null) {
      done.delete(step.stage) // an earlier step of the same stage may have gone well
      say(`Done before the failure: ${done.size === 0 ? "nothing" : [...done].join(", ")}.`)
      say(`Failed: ${step.stage} -- ${problem}. Exit code ${step.exitCode}. A new run goes on from here.`)
      return step.exitCode
    }
    done.add(step.stage)
  }
  say(`Done: ${[...done].join(", ")}.`)
  for (const warning of warnings) say(`Warning, to be done by hand: ${warning}.`)
  if (platform === "win64" && !existsSync(join(aWorkspaceDir, SPECTRUM_WORKER))) {
    say("The spectrum worker is not built: without it the editor shows no wave and no spectra. SpectrumCore\\scripts\\build_fftw_worker_probe_x64.bat builds it and puts it into every host.")
  }
  if (platform === "win64") say("The browser of the UI tests is not installed. Once: cd MindWaveCore\\uitest && node node_modules\\playwright\\cli.js install chromium")
  return 0
}

if (import.meta.main) process.exitCode = bootstrap(process.argv.slice(2), resolve(import.meta.dir, "..", ".."), process.env.HK_DRY_RUN === "1")
