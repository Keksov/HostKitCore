// What the operating system must have before the workspace can be installed and built on Linux and macOS.
// Plan linux-macos, LMX2.3 (LMX-D4): the ONE list. It checks and prints the ready command; it installs nothing and
// never calls sudo. The only names repeated elsewhere are curl and unzip in run-with-bun.sh, which runs before there is a
// Bun; prerequisites.test.ts holds the two together.
//
//   bun HostKitCore/scripts/prerequisites.ts [--stand]
//
// --stand adds what only the test stands need. Exit codes: 0 -- all there; 1 -- something is missing; 2 -- a platform
// that is not one of the workspace's. On Windows only git and Windows PowerShell are asked for.
import { spawnSync } from "node:child_process"
import { existsSync, readFileSync } from "node:fs"
import { delimiter, join } from "node:path"
import { hostPlatformOf, type HostPlatform } from "./init-host.ts"

interface Item {
  /** All of them must be found: commands in PATH; libraries by the file name the program asks the loader for. */
  readonly commands?: readonly string[]
  readonly libraries?: readonly string[]
  /** The package of Ubuntu 24.04 (apt) or of Homebrew. */
  readonly package: string
  readonly why: string
}

const CHROMIUM = "Chromium of the UI tests"

/** The Chromium part is Playwright's own list for ubuntu24.04-x64 (playwright-core 1.62, its nativeDeps). */
const LINUX: readonly Item[] = [
  { commands: ["gcc", "g++", "make", "ld"], package: "build-essential", why: "compiler and linker" },
  { commands: ["cmake"], package: "cmake", why: "builds FFTW and avtx" },
  { commands: ["ninja"], package: "ninja-build", why: "builds FFTW and avtx" },
  { commands: ["curl"], package: "curl", why: "downloads Bun and the toolchain" },
  { commands: ["unzip"], package: "unzip", why: "unpacks Bun" },
  { commands: ["git"], package: "git", why: "clones the repositories" },
  { libraries: ["libportaudio.so.2"], package: "libportaudio2", why: "the engine's sound output" },
  { libraries: ["libsndfile.so.1"], package: "libsndfile1", why: "the engine's FLAC and other sound files" },
  { libraries: ["libmpg123.so.0"], package: "libmpg123-0t64", why: "MP3 files in the spectrum worker" },
  { libraries: ["libopusfile.so.0"], package: "libopusfile0", why: "Opus files in the spectrum worker" },
  { libraries: ["libasound.so.2"], package: "libasound2t64", why: CHROMIUM },
  { libraries: ["libatk-bridge-2.0.so.0"], package: "libatk-bridge2.0-0t64", why: CHROMIUM },
  { libraries: ["libatk-1.0.so.0"], package: "libatk1.0-0t64", why: CHROMIUM },
  { libraries: ["libatspi.so.0"], package: "libatspi2.0-0t64", why: CHROMIUM },
  { libraries: ["libcairo.so.2"], package: "libcairo2", why: CHROMIUM },
  { libraries: ["libcups.so.2"], package: "libcups2t64", why: CHROMIUM },
  { libraries: ["libdbus-1.so.3"], package: "libdbus-1-3", why: CHROMIUM },
  { libraries: ["libdrm.so.2"], package: "libdrm2", why: CHROMIUM },
  { libraries: ["libgbm.so.1"], package: "libgbm1", why: CHROMIUM },
  { libraries: ["libglib-2.0.so.0"], package: "libglib2.0-0t64", why: CHROMIUM },
  { libraries: ["libnspr4.so"], package: "libnspr4", why: CHROMIUM },
  { libraries: ["libnss3.so"], package: "libnss3", why: CHROMIUM },
  { libraries: ["libpango-1.0.so.0"], package: "libpango-1.0-0", why: CHROMIUM },
  { libraries: ["libX11.so.6"], package: "libx11-6", why: CHROMIUM },
  { libraries: ["libxcb.so.1"], package: "libxcb1", why: CHROMIUM },
  { libraries: ["libXcomposite.so.1"], package: "libxcomposite1", why: CHROMIUM },
  { libraries: ["libXdamage.so.1"], package: "libxdamage1", why: CHROMIUM },
  { libraries: ["libXext.so.6"], package: "libxext6", why: CHROMIUM },
  { libraries: ["libXfixes.so.3"], package: "libxfixes3", why: CHROMIUM },
  { libraries: ["libxkbcommon.so.0"], package: "libxkbcommon0", why: CHROMIUM },
  { libraries: ["libXrandr.so.2"], package: "libxrandr2", why: CHROMIUM },
]

const LINUX_STAND: readonly Item[] = [
  { commands: ["aplay"], package: "alsa-utils", why: "sound checks on the stand" },
  { commands: ["xdg-open"], package: "xdg-utils", why: "opening the browser on the stand" },
]

/** curl and unzip are part of macOS; the compiler, the linker and git come with the Command Line Tools. */
const MACOS: readonly Item[] = [
  { commands: ["cmake"], package: "cmake", why: "builds FFTW and avtx" },
  { commands: ["ninja"], package: "ninja", why: "builds FFTW and avtx" },
  { libraries: ["libportaudio.2.dylib"], package: "portaudio", why: "the engine's sound output" },
  { libraries: ["libsndfile.1.dylib"], package: "libsndfile", why: "the engine's FLAC and other sound files" },
  { libraries: ["libmpg123.0.dylib"], package: "mpg123", why: "MP3 files in the spectrum worker" },
  { libraries: ["libopusfile.0.dylib"], package: "opusfile", why: "Opus files in the spectrum worker" },
]

const NODE_WHY = "runs the UI tests, whose TypeScript it reads as is"
/** Ubuntu 24.04 itself has only Node 18; the snap is the Node.js project's own, 24 is its LTS line. */
const NODE_SNAP = "sudo snap install node --classic --channel=24"

/** Node that runs .ts files without a flag: 22.18, 23.6, everything later. */
export const nodeIsFit = (aVersion: string): boolean => {
  const [major = 0, minor = 0] = aVersion.trim().replace(/^v/u, "").split(".").map(Number)
  return major >= 24 || (major === 23 && minor >= 6) || (major === 22 && minor >= 18)
}

export interface NodeFile {
  readonly path: string
  /** "" -- the file is there and does not run. */
  readonly version: string
}

export interface PrerequisiteFacts {
  readonly platform: HostPlatform
  readonly stand: boolean
  readonly hasCommand: (aName: string) => boolean
  readonly hasLibrary: (aFile: string) => boolean
  /** Every `node` of PATH, in its order: the first one is what a script gets. */
  readonly nodes: readonly NodeFile[]
  /** Linux: ID and VERSION_ID of /etc/os-release, "ubuntu 24.04". */
  readonly distribution: string
  readonly hasSnap: boolean
  /** macOS. */
  readonly hasCommandLineTools: boolean
  readonly brew: "in PATH" | "not in PATH" | "missing"
  /** macOS: the command is in Homebrew's folder, whether or not PATH names it. */
  readonly inBrewDir: (aName: string) => boolean
}

export interface PrerequisiteReport {
  /** "<what> -- <why>", one line each; empty -- everything is there. */
  readonly missing: readonly string[]
  /** To be run in this order. */
  readonly commands: readonly string[]
  readonly notes: readonly string[]
}

const UBUNTU = "ubuntu 24.04"
const BREW_SHELLENV = 'eval "$(/opt/homebrew/bin/brew shellenv)"'

const absent = (aFacts: PrerequisiteFacts, aItem: Item): readonly string[] => [
  ...(aItem.commands ?? []).filter((aName) => !aFacts.hasCommand(aName)),
  ...(aItem.libraries ?? []).filter((aFile) => !aFacts.hasLibrary(aFile)),
]

const nodeProblem = (aFacts: PrerequisiteFacts): string | null => {
  const first = aFacts.nodes[0]
  if (first === undefined) return "node"
  if (nodeIsFit(first.version)) return null
  return `node 22.18 or later (${first.path} is ${first.version === "" ? "broken" : first.version})`
}

const linuxReport = (aFacts: PrerequisiteFacts): PrerequisiteReport => {
  const missing: string[] = []
  const packages: string[] = []
  const commands: string[] = []
  const notes: string[] = []
  for (const item of aFacts.stand ? [...LINUX, ...LINUX_STAND] : LINUX) {
    const gone = absent(aFacts, item)
    if (gone.length === 0) continue
    missing.push(`${gone.join(", ")} (package ${item.package}) -- ${item.why}`)
    packages.push(item.package)
  }
  if (packages.length > 0) {
    if (aFacts.distribution === UBUNTU) commands.push(`sudo apt update && sudo apt install ${packages.join(" ")}`)
    else notes.push(`The package names are those of Ubuntu 24.04; this is ${aFacts.distribution === "" ? "another system" : aFacts.distribution}, find their counterparts.`)
  }
  const node = nodeProblem(aFacts)
  if (node !== null) {
    missing.push(`${node} -- ${NODE_WHY}`)
    const fit = aFacts.nodes.find((aNode) => nodeIsFit(aNode.version))
    if (fit === undefined) {
      if (aFacts.hasSnap) commands.push(NODE_SNAP)
      else notes.push("Node.js: https://nodejs.org/en/download")
    }
    // An old node in /usr/bin comes before /snap/bin in PATH and would hide the new one.
    if (aFacts.nodes.length > 0 && (fit !== undefined || aFacts.hasSnap)) {
      const dir = fit === undefined ? "/snap/bin" : fit.path.slice(0, fit.path.lastIndexOf("/"))
      commands.push(`export PATH="${dir}:$PATH"`)
      notes.push(`The export lasts for this terminal only; add the line to ~/.profile, or uninstall the old Node (${aFacts.nodes[0]?.path ?? "node"}).`)
    }
  }
  return { missing, commands, notes }
}

const macosReport = (aFacts: PrerequisiteFacts): PrerequisiteReport => {
  const missing: string[] = []
  const formulae: string[] = []
  const commands: string[] = []
  const notes: string[] = []
  if (!aFacts.hasCommandLineTools) {
    missing.push("Command Line Tools -- compiler, linker and git")
    commands.push("xcode-select --install")
  }
  const need = (aWhat: string, aWhy: string, aFormula: string, aPresent: boolean): void => {
    missing.push(`${aWhat} -- ${aWhy}${aPresent ? "; installed, but its folder is not in PATH" : ""}`)
    if (!aPresent) formulae.push(aFormula)
  }
  for (const item of MACOS) {
    const gone = absent(aFacts, item)
    if (gone.length > 0) need(gone.join(", "), item.why, item.package, (item.commands ?? []).some(aFacts.inBrewDir))
  }
  const node = nodeProblem(aFacts)
  if (node !== null) need(node, NODE_WHY, "node", aFacts.nodes.length === 0 && aFacts.inBrewDir("node"))

  if (missing.length > 0 && aFacts.brew === "not in PATH") {
    commands.push(BREW_SHELLENV)
    notes.push("The eval lasts for this terminal only; add the line to ~/.zprofile.")
  }
  if (formulae.length > 0) {
    if (aFacts.brew === "missing") notes.push("Homebrew comes first: https://brew.sh")
    commands.push(`brew install ${formulae.join(" ")}`)
  }
  return { missing, commands, notes }
}

export const prerequisiteReport = (aFacts: PrerequisiteFacts): PrerequisiteReport => {
  if (aFacts.platform === "linux-x86_64") return linuxReport(aFacts)
  if (aFacts.platform === "macos-arm64") return macosReport(aFacts)
  return { missing: [], commands: [], notes: [] }
}

export const describeReport = (aReport: PrerequisiteReport): readonly string[] => {
  if (aReport.missing.length === 0) return ["Everything is there."]
  return [
    "Missing:",
    ...aReport.missing.map((aLine) => `  ${aLine}`),
    ...(aReport.commands.length === 0 ? [] : ["Run:", ...aReport.commands.map((aLine) => `  ${aLine}`)]),
    ...aReport.notes,
    "Then run this again.",
  ]
}

const output = (aCommand: string, aArgs: readonly string[]): string => {
  const run = spawnSync(aCommand, aArgs, { encoding: "utf8", timeout: 60_000, windowsHide: true })
  return run.status === 0 ? run.stdout : ""
}

const BREW_DIRS = ["/opt/homebrew", "/usr/local"] as const

const collectFacts = (aPlatform: HostPlatform, aStand: boolean): PrerequisiteFacts => {
  const linux = aPlatform === "linux-x86_64"
  const macos = aPlatform === "macos-arm64"
  const pathDirs = (process.env.PATH ?? "").split(delimiter).filter((aDir) => aDir !== "")
  // The loader's own cache: a package may put the file in any of its folders. /sbin is not in every user's PATH.
  const libraries = linux
    ? new Set(output("/sbin/ldconfig", ["-p"]).split("\n").filter((aLine) => aLine.includes("x86-64")).map((aLine) => aLine.trim().split(" ")[0]))
    : new Set<string>()
  const release = linux && existsSync("/etc/os-release") ? readFileSync("/etc/os-release", "utf8") : ""
  const field = (aName: string): string => new RegExp(`^${aName}="?([^"\\n]*)`, "mu").exec(release)?.[1] ?? ""
  return {
    platform: aPlatform,
    stand: aStand,
    hasCommand: (aName) => Bun.which(aName) !== null,
    hasLibrary: linux
      ? (aFile) => libraries.has(aFile)
      : (aFile) => BREW_DIRS.some((aDir) => existsSync(join(aDir, "lib", aFile))),
    nodes: linux || macos
      ? pathDirs.map((aDir) => join(aDir, "node")).filter((aPath) => existsSync(aPath))
        .map((aPath) => ({ path: aPath, version: output(aPath, ["--version"]).trim() }))
      : [],
    distribution: `${field("ID")} ${field("VERSION_ID")}`.trim(),
    hasSnap: Bun.which("snap") !== null,
    // git and clang of /usr/bin are stubs that open an installer window, so their presence says nothing.
    hasCommandLineTools: macos && output("/usr/bin/xcode-select", ["-p"]) !== "",
    brew: Bun.which("brew") !== null ? "in PATH" : existsSync("/opt/homebrew/bin/brew") ? "not in PATH" : "missing",
    inBrewDir: (aName) => BREW_DIRS.some((aDir) => existsSync(join(aDir, "bin", aName))),
  }
}

/** Prints what is missing and how to get it; the exit code of the command line. */
/** Windows: everything else is brought by the bootstrap itself. */
export const missingOnWindows = (aHasCommand: (aName: string) => boolean): readonly string[] => [
  ...(aHasCommand("git") ? [] : ["git is not in PATH. Install Git for Windows (https://git-scm.com/download/win) and run the bootstrap again."]),
  ...(aHasCommand("powershell") ? [] : ["powershell is not in PATH. It is a part of Windows: add %SystemRoot%\\System32\\WindowsPowerShell\\v1.0 to PATH."]),
]

export const checkPrerequisites = (aStand: boolean): number => {
  const say = (aText: string): void => { console.log(`[prerequisites] ${aText}`) }
  const platform = hostPlatformOf(process.platform, process.arch)
  if (platform === null) {
    say(`Unsupported platform: ${process.platform} ${process.arch}. The workspace runs on Windows x64, Linux x64 and macOS arm64.`)
    return 2
  }
  if (platform === "win64") {
    const missing = missingOnWindows((aName) => Bun.which(aName) !== null)
    for (const line of missing) say(line)
    return missing.length === 0 ? 0 : 1
  }
  const report = prerequisiteReport(collectFacts(platform, aStand))
  for (const line of describeReport(report)) say(line)
  return report.missing.length === 0 ? 0 : 1
}

if (import.meta.main) process.exitCode = checkPrerequisites(process.argv.includes("--stand"))
