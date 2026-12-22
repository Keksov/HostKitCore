// load-aware-deadlines LAD2.1 (LAD-D8): сторож простоя машины и его сообщение страницам.
//
// Запирается: простаивало хоть одно ядро — молчание; ни одного — сообщение с длиной отрезка; счётчики не работают —
// молчание (таймеры страниц идут как обычные); настоящие счётчики на этой машине идут; таймер сторожа процесс не держит.

import { describe, expect, test } from "bun:test"
import { join } from "node:path"

import { createCpuIdleWatch, noIdleBetween, type CpuCoreTimes } from "./cpu-idle-watch"
import type { UiCpuBusy } from "./ui-cpu-busy"

const cores = (...aIdle: number[]): readonly CpuCoreTimes[] => aIdle.map((idle) => ({ idle, total: 1_000 }))
const later = (...aIdle: number[]): readonly CpuCoreTimes[] => aIdle.map((idle) => ({ idle, total: 2_000 }))

describe("LAD2.1 (LAD-D8): сторож простоя", () => {
  test("не простаивало ни одно ядро — да; хоть одно простаивало — нет", () => {
    expect(noIdleBetween(cores(5, 9), later(5, 9))).toBe(true)
    expect(noIdleBetween(cores(5, 9), later(5, 10))).toBe(false)
  })

  test("счётчики не работают — «данных нет», а не «процессор занят»", () => {
    expect(noIdleBetween([], [])).toBe(false)
    expect(noIdleBetween(cores(5), later(5, 9))).toBe(false)
    expect(noIdleBetween(cores(0, 0), cores(0, 0))).toBe(false)
  })

  test("сообщение — на каждый отрезок без простоя, с его длиной; сбой чтения не роняет", () => {
    const seen: UiCpuBusy[] = []
    const reads: (readonly CpuCoreTimes[] | null)[] = [
      cores(1, 1),
      later(1, 1),
      [{ idle: 1, total: 3_000 }, { idle: 2, total: 3_000 }],
      null,
      later(1, 1),
    ]
    let at = 0
    let step = 0
    const tick = createCpuIdleWatch({
      publish: (aEvent) => seen.push(aEvent),
      now: () => at,
      readCores: () => {
        const read = reads[step++]
        if (read === null || read === undefined) throw new Error("отказ")
        return read
      },
    })
    for (const ms of [1_004, 1_000, 1_000, 1_000]) {
      at += ms
      tick()
    }
    expect(seen).toEqual([{ type: "ui_cpu_busy", ms: 1_004 }])
  })

  test("настоящие счётчики идут, и таймер сторожа процесс не держит", async () => {
    const url = Bun.pathToFileURL(join(import.meta.dir, "cpu-idle-watch.ts")).href
    const script = [
      `const { startCpuIdleWatch } = await import(${JSON.stringify(url)})`,
      `const { cpus } = await import("node:os")`,
      `const total = () => cpus().map(({ times: t }) => t.idle + t.user + t.sys + t.nice + t.irq)`,
      `startCpuIdleWatch(() => {})`,
      `const before = total(); await Bun.sleep(500); const after = total()`,
      `console.log(after.length > 0 && after.every((aCore, i) => aCore > before[i]) ? "идут" : "стоят")`,
    ].join("\n")
    const proc = Bun.spawn([process.execPath, "-e", script], { stdout: "pipe", stderr: "inherit" })
    const timer = setTimeout(() => proc.kill(), 15_000)
    const out = await new Response(proc.stdout).text()
    const code = await proc.exited
    clearTimeout(timer)
    expect(out.trim()).toBe("идут")
    expect(code).toBe(0)
  }, 20_000)
})
