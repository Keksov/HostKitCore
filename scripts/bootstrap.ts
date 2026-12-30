// Prepares the workspace on Linux and macOS: the repositories and everything the hosts, the components and the UI tests
// depend on. Plan linux-macos, LMX2.4 (LMX-D8): the TypeScript twin of win_x64-bootstrap.bat, which Windows still uses.
//
//   ./bootstrap.sh                      the entry, at the workspace root (it brings the Bun that runs this file)
//
// A second run repeats nothing that is in place. HK_DRY_RUN=1 prints the plan and changes nothing.
// Unlike the .bat, a failed stage always gives a non-zero exit code; the codes are the .bat's where it has that stage:
//   1 wrong arguments      2 a system package is missing, or not the workspace's platform      3 repositories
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
)

/** What is installed besides the hosts: the components' own dependencies and the UI tests. */
const COMPONENTS = [
  { stage: "GnauralCore", exitCode: 11, dir: "GnauralCore/server" },
  { stage: "GnauralCore", exitCode: 11, dir: "GnauralCore/ui" },
  { stage: "HostKitCore", exitCode: 12, dir: "HostKitCore/ui" },
  { stage: "uitest", exitCode: 14, dir: "MindWaveCore/uitest" },
] as const

/** Everything after the system packages, in order. */
export const bootstrapPlan = (
  aPlatform: HostPlatform,
  aRepos: readonly RepoEntry[],
  aIsPresent: (aRepo: string) => boolean,
  aHosts: readonly BootstrapHost[],
): readonly BootstrapStep[] => {
  const runsHere = (aHost: BootstrapHost): boolean => aHost.platforms.includes(aPlatform)
  return [
    ...aRepos.filter((aRepo) => !aIsPresent(aRepo.name))
      .map((aRepo): BootstrapStep => ({ kind: "clone", stage: "repositories", exitCode: 3, repo: aRepo })),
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
    case "browser": return "playwright install chromium (kept in the user's cache folder, outside the workspace)"
  }
}

const say = (aText: string): void => { console.log(`[bootstrap] ${aText}`) }

const run = (aCommand: string, aArgs: readonly string[], aCwd: string, aEnv: Readonly<Record<string, string>> = {}): string | null => {
  const result = spawnSync(aCommand, aArgs, { cwd: aCwd, stdio: "inherit", windowsHide: true, env: { ...process.env, ...aEnv } })
  if (result.error !== undefined) return `${aCommand} did not start: ${result.error.message}`
  return result.status === 0 ? null : `${aCommand} ${aArgs[0] ?? ""}: ${result.signal ?? `exit code ${result.status}`}`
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
    case "browser":
      // Under node, as the UI tests themselves: Playwright is not made for Bun.
      return run("node", [join("node_modules", "playwright", "cli.js"), "install", "chromium"], join(aWorkspaceDir, aStep.dir))
  }
}

export const bootstrap = (aArgs: readonly string[], aWorkspaceDir: string, aDryRun: boolean): number => {
  if (aArgs.length > 0) {
    say(`Unknown argument: ${aArgs[0]}. Usage: ./bootstrap.sh`)
    return 1
  }
  const platform = hostPlatformOf(process.platform, process.arch)
  if (platform === "win64") {
    say("On Windows the workspace is prepared by win_x64-bootstrap.bat.")
    return 2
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

  const steps = bootstrapPlan(platform, repos, (aRepo) => existsSync(join(aWorkspaceDir, aRepo)), hosts)
  if (aDryRun) {
    for (const step of steps) say(`plan: ${describeStep(step)}`)
    return 0
  }
  const bun = join(aWorkspaceDir, hosts.find((aHost) => aHost.platforms.includes(platform))?.serverDir ?? "", "bun")
  const done = new Set<string>()
  for (const step of steps) {
    say(describeStep(step))
    const problem = follow(step, aWorkspaceDir, bun)
    if (problem !== null) {
      done.delete(step.stage) // an earlier step of the same stage may have gone well
      say(`Done before the failure: ${done.size === 0 ? "nothing" : [...done].join(", ")}.`)
      say(`Failed: ${step.stage} -- ${problem}. Exit code ${step.exitCode}. A new run goes on from here.`)
      return step.exitCode
    }
    done.add(step.stage)
  }
  say(`Done: ${[...done].join(", ")}.`)
  say("Not prepared yet on this platform: the spectrum worker (plan linux-macos).")
  return 0
}

if (import.meta.main) process.exitCode = bootstrap(process.argv.slice(2), resolve(import.meta.dir, "..", ".."), process.env.HK_DRY_RUN === "1")
