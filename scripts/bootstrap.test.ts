// linux-macos LMX2.4 (LMX-D8): план бутстрапа Linux и macOS — что клонируется, какие хосты ставятся на этой платформе, в
// каких папках идёт bun install, с каким кодом выходит каждая стадия. Проверяется под Windows: решение чистое. Сама
// установка (сеть, браузер) — на ВМ и маке, руками.
import { describe, expect, test } from "bun:test"
import { spawnSync } from "node:child_process"
import { existsSync, readFileSync } from "node:fs"
import { join, resolve } from "node:path"
import { bootstrap, bootstrapPlan, describeStep, parseHosts, parseRepos, parseWindowsArgs, type BootstrapStep } from "./bootstrap.ts"

const WORKSPACE = resolve(import.meta.dir, "..", "..")
const read = (aName: string): string => readFileSync(join(WORKSPACE, aName), "utf8")
const repos = parseRepos(read("workspace-repos.txt"))
const hosts = parseHosts(read("hosts.json"))
const plan = (aPlatform: "linux-x86_64" | "macos-arm64" | "win64", aIsPresent: (aRepo: string) => boolean = () => true) =>
  bootstrapPlan(aPlatform, repos, aIsPresent, hosts)
const dirs = (aSteps: readonly BootstrapStep[]) => aSteps.flatMap((aStep) => (aStep.kind === "install" ? [`${aStep.exitCode} ${aStep.dir}`] : []))

describe("бутстрап: план на настоящих workspace-repos.txt и hosts.json", () => {
  test("Linux и macOS: ставится один Gnauralcity, у MindWave — только зависимости программы типов", () => {
    for (const platform of ["linux-x86_64", "macos-arm64"] as const) {
      const steps = plan(platform)
      expect(steps.flatMap((aStep) => (aStep.kind === "host" ? [aStep.serverDir] : []))).toEqual(["Gnauralcity/server"])
      expect(dirs(steps)).toEqual([
        "11 GnauralCore/server", "11 GnauralCore/ui", "12 HostKitCore/ui", "14 MindWaveCore/uitest", "15 MindWaveCore/server", "15 MindWaveCore/ui",
      ])
      // Компилятор — первым, как в .bat, и с его же кодом; скрипт лежит в VendorsCore.
      expect(steps[0]).toEqual({ kind: "toolchain", stage: "FPC toolchain", exitCode: 4, script: "VendorsCore/fpc/scripts/fpc-install.ts" })
      expect(existsSync(join(WORKSPACE, "VendorsCore/fpc/scripts/fpc-install.ts"))).toBe(true)
      // Движок — сразу за компилятором; код 8 — тоже от .bat.
      expect(steps[1]).toEqual({ kind: "build", stage: "sound engine", exitCode: 8, script: "GnauralCore/cli/build.ts" })
      expect(existsSync(join(WORKSPACE, "GnauralCore/cli/build.ts"))).toBe(true)
      // Воркер спектра: без него в редакторе нет ни волны, ни спектров.
      expect(steps[2]).toEqual({ kind: "build", stage: "spectrum worker", exitCode: 17, script: "SpectrumCore/scripts/build-spectrum.ts" })
      expect(existsSync(join(WORKSPACE, "SpectrumCore/scripts/build-spectrum.ts"))).toBe(true)
      // Хост — до зависимостей: их ставит его Bun. Браузер — последним: ему нужен Playwright из uitest.
      expect(steps[3]?.kind).toBe("host")
      expect(steps.at(-1)?.kind).toBe("browser")
    }
  })

  test("недостающие репо клонируются первыми, со своей веткой; присутствующие пропущены", () => {
    const steps = plan("linux-x86_64", (aRepo) => aRepo !== "SpectrumCore" && aRepo !== "BodyMonitorCore")
    expect(steps.slice(0, 6).map(describeStep)).toEqual([
      "git clone --branch main https://github.com/Keksov/BodyMonitorCore.git BodyMonitorCore",
      "git clone --branch master https://github.com/Keksov/SpectrumCore.git SpectrumCore",
      "FPC toolchain: VendorsCore/fpc/scripts/fpc-install.ts",
      "sound engine: GnauralCore/cli/build.ts",
      "spectrum worker: SpectrumCore/scripts/build-spectrum.ts",
      "host gnauralcity: init-host Gnauralcity/server",
    ])
    expect(plan("linux-x86_64").some((aStep) => aStep.kind === "clone")).toBe(false)
  })

  test("каждая папка плана есть и держит package.json; под Windows ставятся оба хоста", () => {
    for (const line of dirs(plan("linux-x86_64"))) expect([line, existsSync(join(WORKSPACE, line.split(" ")[1]!, "package.json"))]).toEqual([line, true])
    expect(plan("win64").filter((aStep) => aStep.kind === "host")).toHaveLength(2)
  })

  // LMX8.1: порядок и коды — прежнего win_x64-bootstrap.bat.
  test("Windows: стадии и коды, каждый скрипт плана есть на диске", () => {
    const steps = plan("win64")
    expect(steps.map((aStep) => `${aStep.exitCode} ${aStep.stage}`)).toEqual([
      "4 FPC toolchain", "9 SimpleBLE", "5 MindWave runtime", "0 NeuroSky sources", "6 host mindwave", "6 host gnauralcity", "11 GnauralCore", "11 GnauralCore",
      "12 HostKitCore", "14 uitest", "0 AppCore launcher of mindwave", "0 AppCore launcher of gnauralcity", "0 spectrum worker", "7 BodyMonitorCore", "8 sound engine",
    ])
    for (const step of steps) if (step.kind === "script" || step.kind === "build") expect([step.script, existsSync(join(WORKSPACE, step.script))]).toEqual([step.script, true])
    // Код 0 — только у того, что не роняет бутстрап: такой стадии нужно сказать, что делать руками.
    expect(steps.filter((aStep) => aStep.exitCode === 0).every((aStep) => aStep.kind === "script" && aStep.followUp !== undefined)).toBe(true)
  })

  test("Windows: воркер не собран — раскладывать нечего; --skip-build убирает сборки, --fpc-source и --fpc-any меняют источник FPC", () => {
    const stages = (aArgs: readonly string[], aIsPresent: (aPath: string) => boolean = () => true) =>
      bootstrapPlan("win64", repos, aIsPresent, hosts, parseWindowsArgs(aArgs)!)
    expect(stages([], (aPath) => !aPath.endsWith(".exe")).some((aStep) => aStep.stage === "spectrum worker")).toBe(false)
    expect(stages(["--skip-build"]).at(-1)?.stage).toBe("spectrum worker")
    const fpc = (aArg: string) => stages([aArg]).find((aStep) => aStep.stage === "FPC toolchain")
    expect(fpc("--fpc-source")).toMatchObject({ script: "VendorsCore/fpc/scripts/win_x64/fpc_main_build.bat" })
    expect(fpc("--fpc-any")).toMatchObject({ script: "VendorsCore/fpc/scripts/win_x64/fpc_release_setup.bat", fallback: "VendorsCore/fpc/scripts/win_x64/fpc_main_build.bat" })
    expect([parseWindowsArgs(["--fpc-any", "--fpc-source"]), parseWindowsArgs(["--all"])]).toEqual([null, null])
  })
})

describe("бутстрап: отказы", () => {
  test("списки с ошибкой не читаются молча", () => {
    expect(() => parseRepos("# только заголовок\n")).toThrow("no repository")
    expect(() => parseRepos("Repo\thttps://example.com/r.git")).toThrow("a branch are expected")
    expect(() => parseHosts("{")).toThrow("hosts.json is not valid JSON")
    expect(() => parseHosts('{"hosts":[]}')).toThrow("no host")
    expect(() => parseHosts('{"hosts":[{"id":"a","uiDir":"a/ui","serverDir":"a/server"}]}')).toThrow("platforms")
    expect(parseRepos("# x\r\nA\thttps://a main\r\n\r\nB https://b master")).toEqual([
      { name: "A", url: "https://a", branch: "main" }, { name: "B", url: "https://b", branch: "master" },
    ])
  })

  test("неизвестный аргумент — код 1; ключи Windows есть только под Windows", () => {
    expect(bootstrap(["--all"], WORKSPACE, true)).toBe(1)
    expect(bootstrap(["--skip-build"], WORKSPACE, true)).toBe(process.platform === "win32" ? 0 : 1)
  })
})

test("bootstrap.sh корня — LF и 100755 в индексе; HostKitCore он берёт из workspace-repos.txt", () => {
  const sh = read("bootstrap.sh")
  expect(sh).not.toContain("\r")
  expect(sh).toContain('$1 == "HostKitCore"')
  expect(repos.map((aRepo) => aRepo.name)).toContain("HostKitCore")
  const git = spawnSync("git", ["ls-files", "-s", "--", "bootstrap.sh"], { cwd: WORKSPACE, encoding: "utf8" })
  expect(git.stdout.split(" ")[0]).toBe("100755")
})
