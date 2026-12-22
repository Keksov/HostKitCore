// load-aware-deadlines LAD2.1 (LAD-D1, LAD-D2): срок ожидания процесса стоит, пока тому не дают процессор.
//
// Часы подставные. Запирается: процессор есть — срок прежний, до миллисекунды; ждёт — стоит; чередование складывается;
// данных нет или PID неизвестен — обычные часы; опоздавший тик не судит; снятый срок не срабатывает.

import { describe, expect, test } from "bun:test"

import type { CpuWaiters } from "./process-cpu-wait"
import { exitedWithin, startProcessDeadline } from "./process-deadline"

const PID = 42

/** Подставные часы: `advance` будит таймеры в срок, `late` — одним скачком, с опозданием. */
const createClock = () => {
  let at = 0
  let timer: { readonly due: number; readonly fn: () => void } | null = null
  const fire = (): void => {
    const current = timer
    timer = null
    current?.fn()
  }
  return {
    now: () => at,
    setTimer: (aFn: () => void, aMs: number): unknown => (timer = { due: at + aMs, fn: aFn }),
    clearTimer: (): void => { timer = null },
    idle: () => timer === null,
    advance: (aMs: number): void => {
      const end = at + aMs
      while (timer !== null && timer.due <= end) {
        at = timer.due
        fire()
      }
      at = end
    },
    late: (aMs: number): void => {
      at += aMs
      if (timer !== null && timer.due <= at) fire()
    },
  }
}

const start = (aTimeoutMs: number, aWaiters: CpuWaiters, aPid: number | null = PID) => {
  const clock = createClock()
  const expired: number[] = []
  const cancel = startProcessDeadline({ pid: aPid, timeoutMs: aTimeoutMs, waiters: aWaiters, onExpired: () => expired.push(clock.now()), ...clock })
  return { clock, expired, cancel }
}

describe("LAD2.1: срок ожидания процесса", () => {
  test("процессор доступен — срок прежний и срабатывает один раз", () => {
    const { clock, expired } = start(3_500, () => new Set())
    clock.advance(3_499)
    expect(expired).toEqual([])
    clock.advance(10_000)
    expect(expired).toEqual([3_500])
  })

  test("процесс ждёт процессор — срок стоит; дождался — досчитывается остаток", () => {
    let waiting = true
    const { clock, expired } = start(10_000, () => (waiting ? new Set([PID]) : new Set([7])))
    clock.advance(60_000)
    expect(expired).toEqual([])
    waiting = false
    clock.advance(60_000)
    expect(expired).toEqual([70_000])
  })

  test("чередование складывается: засчитана каждая вторая секунда", () => {
    let calls = 0
    const { clock, expired } = start(5_000, () => (++calls % 2 === 0 ? new Set([PID]) : new Set()))
    clock.advance(60_000)
    expect(expired).toEqual([9_000])
  })

  test("данных нет или PID неизвестен — обычные часы", () => {
    const blind = start(5_000, () => null)
    blind.clock.advance(5_000)
    expect(blind.expired).toEqual([5_000])
    let asked = 0
    const unknown = start(5_000, () => { asked += 1; return new Set([PID]) }, null)
    unknown.clock.advance(5_000)
    expect(unknown.expired).toEqual([5_000])
    expect(asked).toBe(0)
  })

  test("стоял сам сервер: опоздавший тик не засчитан и не судит", () => {
    const { clock, expired } = start(1_000, () => new Set())
    clock.late(30_000)
    expect(expired).toEqual([])
    clock.advance(1_000)
    expect(expired).toEqual([31_000])
  })

  test("снятый срок не срабатывает и таймера не оставляет", () => {
    const { clock, expired, cancel } = start(5_000, () => new Set())
    clock.advance(2_500)
    cancel()
    expect(clock.idle()).toBe(true)
    clock.advance(60_000)
    expect(expired).toEqual([])
  })
})

describe("LAD2.5: exitedWithin — вышел ли процесс за срок", () => {
  const child = (aCode: string) => Bun.spawn([process.execPath, "-e", aCode], { stdio: ["ignore", "ignore", "ignore"] })

  test("вышел — true; молчит дольше срока — false, и гасить его — дело вызвавшего", async () => {
    expect(await exitedWithin(child(""), 20_000, () => false)).toBe(true)
    const mute = child("setInterval(() => 0, 1000)")
    expect(await exitedWithin(mute, 300, () => false)).toBe(false)
    expect(mute.exitCode).toBeNull()
    mute.kill()
  })

  test("свой ответ о нехватке — вместо вопроса о процессе: нехватка кончилась, срок досчитан", async () => {
    const mute = child("setInterval(() => 0, 1000)")
    const from = performance.now()
    expect(await exitedWithin(mute, 300, () => performance.now() - from < 1_500)).toBe(false)
    expect(performance.now() - from).toBeGreaterThan(1_500)
    mute.kill()
  })
})
