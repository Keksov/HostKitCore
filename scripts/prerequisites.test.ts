// linux-macos LMX2.3 (LMX-D4): системные предпосылки Linux и macOS — что не найдено и какая команда это ставит. Обе
// платформы проверяются под Windows: решение чистое, факты о системе подставные.
import { describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { checkPrerequisites, describeReport, missingOnWindows, nodeIsFit, prerequisiteReport, type PrerequisiteFacts } from "./prerequisites.ts"

/** Система, на которой есть всё. */
const facts = (aChange: Partial<PrerequisiteFacts> = {}): PrerequisiteFacts => ({
  platform: "linux-x86_64",
  stand: false,
  hasCommand: () => true,
  hasLibrary: () => true,
  nodes: [{ path: "/snap/bin/node", version: "v24.24.0" }],
  distribution: "ubuntu 24.04",
  hasSnap: true,
  hasCommandLineTools: true,
  brew: "in PATH",
  inBrewDir: () => true,
  ...aChange,
})
const without = (...aNames: string[]) => (aName: string) => !aNames.includes(aName)

describe("предпосылки: Linux", () => {
  test("всё на месте — ни недостач, ни команд", () => {
    expect(prerequisiteReport(facts({ stand: true }))).toEqual({ missing: [], commands: [], notes: [] })
    expect(describeReport(prerequisiteReport(facts()))).toEqual(["Everything is there."])
  })

  test("нет одного пакета — он назван вместе с причиной, команда ставит только его", () => {
    const report = prerequisiteReport(facts({ hasCommand: without("unzip") }))
    expect(report.missing).toEqual(["unzip (package unzip) -- unpacks Bun"])
    expect(report.commands).toEqual(["sudo apt update && sudo apt install unzip"])
  })

  test("команды одного пакета дают один пакет; имя пакета — не имя программы", () => {
    const report = prerequisiteReport(facts({ hasCommand: without("gcc", "make", "ninja"), hasLibrary: without("libsndfile.so.1", "libnss3.so") }))
    expect(report.missing[0]).toBe("gcc, make (package build-essential) -- compiler and linker")
    expect(report.commands).toEqual(["sudo apt update && sudo apt install build-essential ninja-build libsndfile1 libnss3"])
  })

  test("alsa-utils и xdg-utils — только для стенда", () => {
    const bare = { hasCommand: without("aplay", "xdg-open") }
    expect(prerequisiteReport(facts(bare)).missing).toEqual([])
    expect(prerequisiteReport(facts({ ...bare, stand: true })).commands).toEqual(["sudo apt update && sudo apt install alsa-utils xdg-utils"])
  })

  test("не Ubuntu 24.04 — недостача названа, чужой команды apt нет", () => {
    const report = prerequisiteReport(facts({ distribution: "fedora 43", hasCommand: without("cmake") }))
    expect(report.missing).toHaveLength(1)
    expect(report.commands).toEqual([])
    expect(report.notes.join(" ")).toContain("fedora 43")
  })
})

describe("предпосылки: Node", () => {
  test("годен тот, что исполняет .ts без флага", () => {
    expect(["v22.18.0", "v23.6.0", "v24.0.0", "v26.15.1"].filter((aVersion) => !nodeIsFit(aVersion))).toEqual([])
    expect(["", "v18.19.1", "v22.17.1", "v23.5.0"].filter(nodeIsFit)).toEqual([])
  })

  test("нет Node — snap; нет и snap — ссылка", () => {
    expect(prerequisiteReport(facts({ nodes: [] })).commands).toEqual(["sudo snap install node --classic --channel=24"])
    const bare = prerequisiteReport(facts({ nodes: [], hasSnap: false }))
    expect(bare.missing).toHaveLength(1)
    expect(bare.commands).toEqual([])
    expect(bare.notes.join(" ")).toContain("https://nodejs.org")
  })

  test("старый Node заслонил бы новый — команда ставит новый впереди в PATH", () => {
    const old = { path: "/usr/bin/node", version: "v18.19.1" }
    const report = prerequisiteReport(facts({ nodes: [old] }))
    expect(report.missing[0]).toContain("/usr/bin/node is v18.19.1")
    expect(report.commands).toEqual(["sudo snap install node --classic --channel=24", 'export PATH="/snap/bin:$PATH"'])
    // Новый уже стоит, но дальше в PATH: ставить нечего.
    const hidden = prerequisiteReport(facts({ nodes: [old, { path: "/opt/node/bin/node", version: "v24.24.0" }] }))
    expect(hidden.missing).toHaveLength(1)
    expect(hidden.commands).toEqual(['export PATH="/opt/node/bin:$PATH"'])
  })
})

describe("предпосылки: macOS", () => {
  const mac = (aChange: Partial<PrerequisiteFacts> = {}) =>
    prerequisiteReport(facts({ platform: "macos-arm64", nodes: [{ path: "/opt/homebrew/bin/node", version: "v26.15.1" }], ...aChange }))

  test("всё на месте", () => {
    expect(mac()).toEqual({ missing: [], commands: [], notes: [] })
  })

  test("не хватает пакетов — одна команда brew", () => {
    const report = mac({ hasCommand: without("cmake", "ninja"), hasLibrary: without("libportaudio.2.dylib"), nodes: [], inBrewDir: () => false })
    expect(report.missing).toHaveLength(4)
    expect(report.commands).toEqual(["brew install cmake ninja portaudio node"])
  })

  test("нет Command Line Tools — своя команда, она первая", () => {
    const report = mac({ hasCommandLineTools: false, hasLibrary: without("libsndfile.1.dylib") })
    expect(report.commands).toEqual(["xcode-select --install", "brew install libsndfile"])
  })

  test("Homebrew есть, но не в PATH: стоящее не ставится заново", () => {
    const report = mac({ brew: "not in PATH", hasCommand: without("cmake", "ninja"), nodes: [], inBrewDir: (aName) => aName !== "ninja" })
    expect(report.missing).toHaveLength(3)
    expect(report.commands).toEqual(['eval "$(/opt/homebrew/bin/brew shellenv)"', "brew install ninja"])
  })

  test("нет Homebrew — сказано, где его взять", () => {
    expect(mac({ brew: "missing", hasCommand: without("cmake"), inBrewDir: () => false }).notes.join(" ")).toContain("https://brew.sh")
  })
})

test("Windows: спрашиваются только git и powershell", () => {
  expect(missingOnWindows(() => true)).toEqual([])
  expect(missingOnWindows((aName) => aName !== "git")).toEqual([expect.stringContaining("git is not in PATH")])
  expect(missingOnWindows(() => false)).toHaveLength(2)
  if (process.platform === "win32") expect(checkPrerequisites(false)).toBe(0)
  expect(prerequisiteReport(facts({ platform: "win64", hasCommand: () => false, hasLibrary: () => false, nodes: [] })).missing).toEqual([])
})

test("run-with-bun.sh просит те же пакеты той же командой: Bun ему ещё негде взять, списка он прочесть не может", () => {
  const script = readFileSync(join(import.meta.dir, "run-with-bun.sh"), "utf8")
  const tools = /^for tool in (.+); do$/mu.exec(script)?.[1]?.split(" ") ?? []
  expect(tools).toEqual(["curl", "unzip"])
  const command = prerequisiteReport(facts({ hasCommand: without(...tools) })).commands[0] ?? ""
  expect(command).toBe("sudo apt update && sudo apt install curl unzip")
  expect(script).toContain(command.replace(" curl unzip", "$missing"))
})
