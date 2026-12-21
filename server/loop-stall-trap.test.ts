// light-routes-load LRL2.2 (LRL-D11, F-0149): ловушка стоянки цикла событий.
//
// Что запирается:
//   * порог: опоздание не больше LOOP_STALL_THRESHOLD_MS — молчание, больше — строка с числами отрезка;
//   * «считал» / «ждал» решает процессор ГЛАВНОГО потока, а не процесса: чужие потоки, нажёгшие больше отрезка, ожидание
//     главного в счёт не превращают;
//   * на настоящем сервере: отдельный процесс поднимает НАСТОЯЩИЙ `startHostServer`, встаёт сначала счётом, затем
//     ожиданием — в `loop-stall.log` каталога диагностики ровно две строки, «считал» и «ждал».

import { describe, expect, test } from "bun:test"
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { LOOP_STALL_LOG_FILE_NAME, LOOP_STALL_THRESHOLD_MS, LOOP_STALL_TICK_MS, loopStallLine, type LoopStallSample } from "./loop-stall-trap"

const zero: LoopStallSample = { at: 0, threadUserMs: 0, threadSystemMs: 0, processCpuMs: 0, pageFaults: 0 }

describe("LRL2.2 (LRL-D11): ловушка стоянки цикла событий", () => {
  test("порог: ровно порог — молчание, больше — строка", () => {
    const edge = LOOP_STALL_TICK_MS + LOOP_STALL_THRESHOLD_MS
    expect(loopStallLine(zero, { ...zero, at: edge })).toBeNull()
    expect(loopStallLine(zero, { ...zero, at: edge + 1 })).toContain(`ms=${LOOP_STALL_THRESHOLD_MS + 1} `)
  })

  test("«считал» и «ждал» — по процессору главного потока, не процесса", () => {
    const computed = loopStallLine(zero, { at: 6_200, threadUserMs: 5_000, threadSystemMs: 900, processCpuMs: 6_100, pageFaults: 7 })
    expect(computed).toBe("цикл событий стоял ms=6000 главный поток считал: user=5000 system=900 процесс=6100 pageFaults=7")
    const waited = loopStallLine(zero, { at: 6_200, threadUserMs: 30, threadSystemMs: 20, processCpuMs: 9_000, pageFaults: 0 })
    expect(waited).toBe("цикл событий стоял ms=6000 главный поток ждал: user=30 system=20 процесс=9000 pageFaults=0")
  })

  test("настоящий startHostServer: стоянка счётом и стоянка ожиданием — две строки в loop-stall.log", async () => {
    const dir = mkdtempSync(join(tmpdir(), "hk-lrl22-trap-"))
    try {
      const diagnosticsDir = join(dir, "var")
      const startUrl = Bun.pathToFileURL(join(import.meta.dir, "start.ts")).href
      const script = [
        `const { startHostServer } = await import(${JSON.stringify(startUrl)})`,
        `const host = startHostServer({ port: 0, idleTimeout: 0, publicDir: ${JSON.stringify(dir)}, diagnosticsDir: ${JSON.stringify(diagnosticsDir)},`,
        `  admin: { uiDir: ${JSON.stringify(dir)}, restart: { cwd: ${JSON.stringify(dir)}, entry: "none.ts" } }, modules: [] })`,
        `const rest = () => new Promise((r) => setTimeout(r, 700))`,
        `await rest()`,
        // Счёт — до набранного времени ПРОЦЕССОРА, а не часов: на загруженной машине часы идут, а поток стоит в очереди.
        `const cpu = () => { const c = process.threadCpuUsage(); return (c.user + c.system) / 1000 }`,
        `const from = cpu(); while (cpu() - from < 2000) {}`,
        `await rest()`,
        `Bun.sleepSync(2000)`,
        `await rest()`,
        `host.server.stop(true)`,
        `process.exit(0)`,
      ].join("\n")
      const proc = Bun.spawn([process.execPath, "-e", script], { cwd: dir, stdout: "pipe", stderr: "pipe" })
      const [out, err] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text()])
      await proc.exited
      const logPath = join(diagnosticsDir, LOOP_STALL_LOG_FILE_NAME)
      if (!existsSync(logPath)) throw new Error(`ловушка ничего не записала:\n${out}\n${err}`)
      const lines = readFileSync(logPath, "utf8").trim().split("\n")
      expect(lines.map((aLine) => /главный поток (\S+):/u.exec(aLine)?.[1])).toEqual(["считал", "ждал"])
      for (const line of lines) expect(line).toMatch(/^\d{4}-\d\d-\d\dT[\d:.]+Z pid=\d+ цикл событий стоял ms=\d{4,} .*pageFaults=\d+ rssMB=\d+ heapMB=\d+$/u)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }, 30_000)
})
