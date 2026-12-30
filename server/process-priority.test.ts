// light-routes-load LRL2.2 (LRL-D9, F-0148): сервер хоста — «выше обычного», его дети — обычные.
//
// Что запирается:
//   * `raiseServerPriority` просит у ОС для текущего процесса (PID 0) PRIORITY_ABOVE_NORMAL; отказ ОС сервер не роняет
//     — строка в вывод и `false`;
//   * на настоящей ОС: отдельный процесс поднимает НАСТОЯЩИЙ `startHostServer` (порт 0, без модулей) — его класс
//     ABOVE_NORMAL (−7), а дочерний процесс, порождённый им так же, как сервер порождает рендеры и движок
//     (`Bun.spawn` без класса), — NORMAL (0). Второе — несущая предпосылка LRL-D9: унаследуй дети повышение, рендеры
//     обогнали бы и сервер, и программы владельца. Тестовый раннер сам не поднимается — всё в дочернем процессе.

import { describe, expect, test } from "bun:test"
import { mkdtempSync, rmSync } from "node:fs"
import { constants } from "node:os"
import { join } from "node:path"
import { tmpdir } from "node:os"

import { HOST_SERVER_PRIORITY, raiseServerPriority } from "./process-priority"

describe("LRL2.2 (LRL-D9): класс процесса сервера хоста", () => {
  test("raiseServerPriority: текущий процесс (PID 0) — PRIORITY_ABOVE_NORMAL; отказ ОС — строка и false, без исключения", () => {
    expect(HOST_SERVER_PRIORITY).toBe(constants.priority.PRIORITY_ABOVE_NORMAL)
    const calls: Array<[number, number]> = []
    const lines: string[] = []
    expect(raiseServerPriority({ platform: "win32", setPriority: (aPid, aPriority) => calls.push([aPid, aPriority]), log: (aLine) => lines.push(aLine) })).toBe(true)
    expect(calls).toEqual([[0, constants.priority.PRIORITY_ABOVE_NORMAL]])
    expect(lines).toEqual(["[host] приоритет процесса сервера: выше обычного (LRL-D9)"])

    const refused: string[] = []
    const ok = raiseServerPriority({
      platform: "win32",
      setPriority: () => {
        throw new Error("EACCES")
      },
      log: (aLine) => refused.push(aLine),
    })
    expect(ok).toBe(false)
    expect(refused).toEqual(["[host] приоритет процесса сервера не поднят — остаётся обычным: EACCES"])
  })

  test("Linux и macOS: приоритет не трогается — там его унаследовали бы рендеры", () => {
    for (const platform of ["linux", "darwin"] as const) {
      const calls: unknown[] = []
      expect(raiseServerPriority({ platform, setPriority: () => calls.push(1), log: (aLine) => calls.push(aLine) })).toBe(false)
      expect(calls).toEqual([])
    }
  })

  test("настоящая ОС: startHostServer под Windows поднимает свой процесс до −7, а порождённый им — как был до подъёма", async () => {
    const dir = mkdtempSync(join(tmpdir(), "hk-lrl22-"))
    try {
      const startUrl = Bun.pathToFileURL(join(import.meta.dir, "start.ts")).href
      const script = [
        `import { getPriority } from "node:os"`,
        `const { startHostServer } = await import(${JSON.stringify(startUrl)})`,
        `const before = getPriority(0)`,
        `const host = startHostServer({ port: 0, idleTimeout: 0, publicDir: ${JSON.stringify(dir)}, diagnosticsDir: ${JSON.stringify(dir)},`,
        `  admin: { uiDir: ${JSON.stringify(dir)}, restart: { cwd: ${JSON.stringify(dir)}, entry: "none.ts" } }, modules: [] })`,
        `const child = Bun.spawn([process.execPath, "-e", "setTimeout(() => {}, 10000)"], { stdin: "ignore", stdout: "ignore", stderr: "ignore" })`,
        `await new Promise((r) => setTimeout(r, 200))`,
        `console.log("LRL22 " + JSON.stringify({ before, server: getPriority(0), child: getPriority(child.pid) }))`,
        `child.kill()`,
        `host.server.stop(true)`,
        `process.exit(0)`,
      ].join("\n")
      const proc = Bun.spawn([process.execPath, "-e", script], { cwd: dir, stdout: "pipe", stderr: "pipe" })
      const [out, err] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text()])
      await proc.exited
      const line = out.split(/\r?\n/u).find((aLine) => aLine.startsWith("LRL22 "))
      if (line === undefined) throw new Error(`процесс сервера не отчитался:\n${out}\n${err}`)
      const seen = JSON.parse(line.slice("LRL22 ".length)) as { before: number; server: number; child: number }
      const windows = process.platform === "win32"
      expect(out.includes("приоритет процесса сервера")).toBe(windows)
      // Вне Windows набор может идти под nice: важно, что сервер и ребёнок остались с тем, с чем начали.
      const before = windows ? constants.priority.PRIORITY_NORMAL : seen.before
      expect(seen).toEqual({ before, server: windows ? constants.priority.PRIORITY_ABOVE_NORMAL : before, child: before })
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }, 30_000)
})
