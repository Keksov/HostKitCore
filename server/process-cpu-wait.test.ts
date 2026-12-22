// load-aware-deadlines LAD2.1 (LAD-D8): кто ждёт процессор.
//
// Что запирается: разбор ответа ядра (готовый поток — ждёт; ждущий, идущий и замороженный — нет; PID 0 не в счёт); снимок
// общий и не чаще срока, сбой — «нет данных», а не бросок; на Windows настоящий снимок работает, и процесс, который
// голодает на одном ядре, в нём ждёт процессор, а спящий — нет.

import { describe, expect, test } from "bun:test"

import { cpuWaiters, createCpuWaiters, parseCpuWaiters } from "./process-cpu-wait"

/** Ответ ядра: процессы с состояниями потоков. */
const systemInfo = (aProcs: readonly { readonly pid: number; readonly states: readonly number[] }[]): Buffer =>
  Buffer.concat(
    aProcs.map(({ pid, states }, aIndex) => {
      const size = 0x100 + states.length * 0x50
      const entry = Buffer.alloc(size)
      entry.writeUInt32LE(aIndex === aProcs.length - 1 ? 0 : size, 0)
      entry.writeUInt32LE(states.length, 4)
      entry.writeBigUInt64LE(BigInt(pid), 0x50)
      states.forEach((aState, i) => entry.writeUInt32LE(aState, 0x100 + i * 0x50 + 0x44))
      return entry
    }),
  )

describe("LAD2.1 (LAD-D8): кто ждёт процессор", () => {
  test("ждёт тот, у кого есть готовый поток; идущие и ждущие потоки — нет", () => {
    const waiters = parseCpuWaiters(
      systemInfo([
        { pid: 0, states: [1, 1] },
        { pid: 10, states: [5, 5, 1] },
        { pid: 11, states: [5, 7] },
        { pid: 12, states: [5, 2, 5] },
        { pid: 13, states: [] },
        { pid: 14, states: [1] },
      ]),
    )
    expect([...waiters]).toEqual([10, 11, 14])
  })

  test("снимок общий в пределах 200 мс; сбой — null и новая попытка потом", () => {
    let at = 0
    let calls = 0
    const waiters = createCpuWaiters(() => {
      calls += 1
      if (calls === 1) throw new Error("отказ ОС")
      return new Set([calls])
    }, () => at)
    expect(waiters()).toBeNull()
    at = 199
    expect(waiters()).toBeNull()
    expect(calls).toBe(1)
    at = 200
    expect(waiters()?.has(2)).toBe(true)
    at = 399
    expect(waiters()?.has(2)).toBe(true)
    at = 400
    expect(waiters()?.has(3)).toBe(true)
  })

  test.skipIf(process.platform !== "win32")("настоящий снимок: процесс с двумя работниками на одном ядре ждёт процессор, спящий — нет", async () => {
    // Два потока считают, ядро одно: в любой миг один из них готов и ждёт. Соседям это стоит одного ядра на секунды.
    const busyScript = `for (let i = 0; i < 2; i += 1) new Worker("data:text/javascript,for(;;);"); setInterval(() => {}, 1000)`
    const pinned = Bun.spawn(
      ["powershell.exe", "-NoProfile", "-Command", "$p = Start-Process -FilePath $env:LAD_BUN -ArgumentList '-e', $env:LAD_JS -PassThru -NoNewWindow; $p.ProcessorAffinity = 2; $p.Id; $p.WaitForExit()"],
      { env: { ...process.env, LAD_BUN: process.execPath, LAD_JS: `"${busyScript.replaceAll('"', '\\"')}"` }, stdout: "pipe", stderr: "ignore" },
    )
    const asleep = Bun.spawn([process.execPath, "-e", "setInterval(() => {}, 100000)"], { stdout: "ignore", stderr: "ignore" })
    let busyPid = 0
    try {
      const reader = pinned.stdout.getReader()
      let text = ""
      while (!/\d+\r?\n/u.test(text)) {
        const { done, value } = await reader.read()
        if (done) throw new Error(`PID голодающего не пришёл: ${text}`)
        text += new TextDecoder().decode(value)
      }
      busyPid = Number(/(\d+)\r?\n/u.exec(text)?.[1])
      await Bun.sleep(1_500)
      let busy = 0
      let sleeping = 0
      for (let i = 0; i < 8; i += 1) {
        const waiters = cpuWaiters()
        if (waiters === null) throw new Error("настоящий снимок не удался")
        if (waiters.has(busyPid)) busy += 1
        if (waiters.has(asleep.pid)) sleeping += 1
        await Bun.sleep(250)
      }
      expect(busy).toBeGreaterThanOrEqual(6)
      expect(sleeping).toBeLessThanOrEqual(1)
    } finally {
      if (busyPid > 0) process.kill(busyPid)
      asleep.kill()
      pinned.kill()
      await Promise.all([asleep.exited, pinned.exited])
    }
  }, 30_000)
})
