// План linux-macos, LMX2.2: установка хоста на трёх платформах. План действий — чистая функция, поэтому выбор Bun для
// Linux и macOS проверяется и под Windows; само действие — на временном рабочем пространстве, без сети.
import { afterAll, describe, expect, test } from "bun:test"
import { spawn, spawnSync } from "node:child_process"
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { bunAssetName, bunReleaseUrl, describePlan, hostInstallPlan, hostPlatformOf, initHost, readBunVersion } from "./init-host.ts"
import type { HostInstallFacts, HostPlatform } from "./init-host.ts"

const REPO = join(import.meta.dir, "..")
const windows = process.platform === "win32"
const BUN = windows ? "bun.exe" : "bun"

const PLACES: Readonly<Record<HostPlatform, { server: string; ui: string; bun: string; neighbour: string; asset: string }>> = {
  win64: {
    server: "C:\\work space\\Host\\server", ui: "C:\\work space\\Host\\ui", bun: "C:\\work space\\Host\\server\\bun.exe",
    neighbour: "C:\\work space\\Other\\server\\bun.exe", asset: "bun-windows-x64",
  },
  "linux-x86_64": {
    server: "/home/u/work space/Host/server", ui: "/home/u/work space/Host/ui", bun: "/home/u/work space/Host/server/bun",
    neighbour: "/home/u/work space/Other/server/bun", asset: "bun-linux-x64",
  },
  "macos-arm64": {
    server: "/Users/u/work space/Host/server", ui: "/Users/u/work space/Host/ui", bun: "/Users/u/work space/Host/server/bun",
    neighbour: "/Users/u/work space/Other/server/bun", asset: "bun-darwin-aarch64",
  },
}

const facts = (aPlatform: HostPlatform, aOver: Partial<HostInstallFacts> = {}): HostInstallFacts => ({
  platform: aPlatform, pinned: "1.4.5", serverDir: PLACES[aPlatform].server, hasUi: true, own: null, neighbours: [],
  running: { path: "/tmp/run/bun", version: "1.3.0" }, avx2: true, ...aOver,
})

describe.each(Object.keys(PLACES) as HostPlatform[])("план установки хоста: %s", (aPlatform) => {
  const place = PLACES[aPlatform]

  test("свой Bun нужной версии остаётся; bun install — в server и ui", () => {
    const plan = hostInstallPlan(facts(aPlatform, { own: { path: place.bun, version: "1.4.5" }, neighbours: [{ path: place.neighbour, version: "1.4.5" }] }))
    expect(plan).toEqual({ pinned: "1.4.5", bunPath: place.bun, bunSource: { kind: "own" }, replaces: null, installDirs: [place.server, place.ui], skippedUiDir: null })
  })

  test("нет своего — сосед той же версии, сосед другой версии пропущен; нет соседа — запущенный; иначе загрузка", () => {
    const old = { path: `${place.neighbour}-old`, version: "1.3.13" }
    const dead = { path: `${place.neighbour}-dead`, version: null }
    const good = { path: place.neighbour, version: "1.4.5" }
    const running = { path: "/tmp/run/bun", version: "1.4.5" }
    expect(hostInstallPlan(facts(aPlatform, { neighbours: [old, dead, good], running })).bunSource).toEqual({ kind: "neighbour", from: place.neighbour })
    expect(hostInstallPlan(facts(aPlatform, { neighbours: [old, dead], running })).bunSource).toEqual({ kind: "running", from: running.path })
    expect(hostInstallPlan(facts(aPlatform, { neighbours: [old, dead] })).bunSource).toEqual({
      kind: "download", asset: place.asset, url: `https://github.com/oven-sh/bun/releases/download/bun-v1.4.5/${place.asset}.zip`,
    })
  })

  test("свой другой версии и свой неисправный — замена, и план это называет", () => {
    const say = (aVersion: string | null): string =>
      describePlan(hostInstallPlan(facts(aPlatform, { own: { path: place.bun, version: aVersion } }))).join("\n")
    expect(say("1.3.13")).toContain(`Bun 1.4.5 in ${place.bun}: the present one is 1.3.13; download: https://`)
    expect(say(null)).toContain("the present one does not run; download: https://")
  })

  test("нет ui/package.json — bun install только в server, и план это говорит", () => {
    const plan = hostInstallPlan(facts(aPlatform, { hasUi: false }))
    expect([plan.installDirs, plan.skippedUiDir]).toEqual([[place.server], place.ui])
    expect(describePlan(plan).join("\n")).toContain(`no bun install in ${place.ui}`)
  })
})

describe("init-host: платформа и сборка Bun", () => {
  test("три платформы рабочего пространства, прочие — отказ", () => {
    expect([["win32", "x64"], ["linux", "x64"], ["darwin", "arm64"], ["darwin", "x64"], ["linux", "arm64"], ["freebsd", "x64"]].map(([aOs, aArch]) => hostPlatformOf(aOs!, aArch!)))
      .toEqual(["win64", "linux-x86_64", "macos-arm64", null, null, null])
  })

  test("Linux без AVX2 получает baseline; прочим AVX2 не важен", () => {
    expect(bunAssetName("linux-x86_64", false)).toBe("bun-linux-x64-baseline")
    for (const platform of ["win64", "macos-arm64"] as const) expect(bunAssetName(platform, false)).toBe(bunAssetName(platform, true))
  })

  test("run-with-bun.sh и .bat качают те же сборки с того же адреса", () => {
    const sh = readFileSync(join(import.meta.dir, "run-with-bun.sh"), "utf8")
    const assets = [...sh.matchAll(/asset=(\S+)/gu)].map((aMatch) => aMatch[1])
    expect(assets).toEqual([bunAssetName("linux-x86_64", true), bunAssetName("linux-x86_64", false), bunAssetName("macos-arm64", true)])
    expect(sh).toContain(`url="${bunReleaseUrl("$pinned", "$asset")}"`)
    const bat = readFileSync(join(import.meta.dir, "run-with-bun.bat"), "utf8")
    expect(bat).toContain(`set "ASSET=${bunAssetName("win64", true)}"`)
    expect(bat).toContain(`set "URL=${bunReleaseUrl("%PINNED%", "%ASSET%")}"`)
  })

  test("каждый .sh репозитория — LF и 100755 в индексе", () => {
    const git = spawnSync("git", ["ls-files", "-s", "--", "*.sh"], { cwd: REPO, encoding: "utf8" })
    expect(git.status).toBe(0)
    const entries = git.stdout.trim().split("\n").map((aLine) => aLine.split(/\s+/u))
    expect(entries.map((aEntry) => aEntry[3])).toContain("scripts/init-host.sh")
    for (const [mode, , , path] of entries) {
      expect([path, mode]).toEqual([path, "100755"])
      expect([path, readFileSync(join(REPO, path!), "utf8").includes("\r")]).toEqual([path, false])
    }
  })
})

describe("init-host на временном рабочем пространстве", () => {
  const root = mkdtempSync(join(tmpdir(), "lmx22 хост-"))
  afterAll(() => rmSync(root, { recursive: true, force: true, maxRetries: 30, retryDelay: 100 }))

  const workspace = (aName: string, aPinned = Bun.version): { readonly dir: string; readonly server: string } => {
    const dir = join(root, aName)
    for (const part of ["server", "ui"]) {
      mkdirSync(join(dir, "Host", part), { recursive: true })
      writeFileSync(join(dir, "Host", part, "package.json"), '{ "name": "host", "private": true }\n')
    }
    writeFileSync(join(dir, "bun-version"), `${aPinned}\r\n`)
    return { dir, server: join(dir, "Host", "server") }
  }

  test("неисправный Bun заменён рабочим, лишнего рядом нет; второй запуск оставляет его", () => {
    const { dir, server } = workspace("замена")
    writeFileSync(join(server, BUN), "не программа\n")
    expect(initHost(server, dir, false)).toBe(0)
    expect(readBunVersion(join(server, BUN))).toBe(Bun.version)
    const placed = statSync(join(server, BUN)).mtimeMs
    expect(readdirSync(server).filter((aName) => aName.includes(".new-"))).toEqual([])
    expect(initHost(server, dir, false)).toBe(0)
    expect(statSync(join(server, BUN)).mtimeMs).toBe(placed)
  }, 60_000)

  test("HK_DRY_RUN ничего не меняет, даже когда нужна загрузка", () => {
    const { dir, server } = workspace("проба", "0.0.1")
    expect(initHost(server, dir, true)).toBe(0)
    expect(readdirSync(server)).toEqual(["package.json"])
  }, 60_000)

  test("не папка хоста, нет аргумента, нет закреплённой версии — код 2", () => {
    const { dir, server } = workspace("отказы")
    expect(initHost(undefined, dir, false)).toBe(2)
    expect(initHost(join(dir, "Host"), dir, false)).toBe(2)
    rmSync(join(dir, "bun-version"))
    expect(initHost(server, dir, false)).toBe(2)
    expect(existsSync(join(server, BUN))).toBe(false)
  })

  // LMX8.3: вход под Windows. Папка с пробелом и кириллицей — в имени корня.
  test.if(windows)("run-with-bun.bat и init-host.bat: Bun соседа, ключи и код скрипта; без Bun — только проба; отказы — код 2", () => {
    const { dir, server } = workspace("вход bat")
    const scripts = join(dir, "HostKitCore", "scripts")
    mkdirSync(scripts, { recursive: true })
    for (const name of ["run-with-bun.bat", "init-host.bat", "init-host.ts"]) copyFileSync(join(import.meta.dir, name), join(scripts, name))
    const probe = join(dir, "проба запуска.ts")
    writeFileSync(probe, "console.log(JSON.stringify([Bun.version, ...process.argv.slice(2)])); process.exitCode = 7\n")
    const bat = (aName: string, ...aArgs: readonly string[]) => {
      const run = spawnSync("cmd.exe", ["/d", "/c", "call", join(scripts, aName), ...aArgs], { cwd: dir, encoding: "utf8", env: { ...process.env, HK_DRY_RUN: "1" } })
      return { code: run.status, out: run.stdout.trim() }
    }
    const absent = bat("run-with-bun.bat", probe, "a b")
    expect([absent.code, absent.out.includes(bunReleaseUrl(Bun.version, "bun-windows-x64"))]).toEqual([0, true])
    writeFileSync(join(server, BUN), "не программа\n")
    expect(bat("run-with-bun.bat", probe).out).toContain("no Bun")
    copyFileSync(process.execPath, join(server, BUN))
    expect(bat("run-with-bun.bat", probe, "a b", "--c")).toEqual({ code: 7, out: JSON.stringify([Bun.version, "a b", "--c"]) })
    // Косая черта в конце пути: так папку дописывает автодополнение cmd.
    expect(bat("init-host.bat", `${server}\\`)).toMatchObject({ code: 0, out: expect.stringContaining(`bun install in ${server}`) })
    expect([bat("run-with-bun.bat").code, bat("init-host.bat").code, bat("init-host.bat", scripts).code]).toEqual([2, 2, 2])
    rmSync(join(dir, "bun-version"))
    expect(bat("run-with-bun.bat", probe).code).toBe(2)
  }, 60_000)

  test("bun install не удался — код 1", () => {
    const { dir, server } = workspace("установка")
    writeFileSync(join(dir, "Host", "ui", "package.json"), "{ это не JSON")
    expect(initHost(server, dir, false)).toBe(1)
  }, 60_000)

  test.if(windows)("Bun держит работающий хост — код 1, прежний файл цел, лишнего рядом нет", async () => {
    const { dir, server } = workspace("занят")
    // Программа, которая живёт сама и на --version отвечает отказом.
    const ping = join(process.env.SystemRoot ?? "C:\\Windows", "System32", "PING.EXE")
    copyFileSync(ping, join(server, BUN))
    const host = spawn(join(server, BUN), ["-n", "60", "127.0.0.1"], { stdio: "ignore" })
    try {
      await new Promise((aResolve, aReject) => { host.once("spawn", aResolve); host.once("error", aReject) })
      expect(initHost(server, dir, false)).toBe(1)
      expect(readFileSync(join(server, BUN)).equals(readFileSync(ping))).toBe(true)
      expect(readdirSync(server).filter((aName) => aName.includes(".new-"))).toEqual([])
    } finally {
      const gone = new Promise((aResolve) => host.once("exit", aResolve))
      host.kill()
      await gone
    }
  }, 60_000)
})
