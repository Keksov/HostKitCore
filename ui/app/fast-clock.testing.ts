// load-aware-deadlines LAD2.5: ускоренные часы для замков на терпеливые сроки. Сроки в коде — секунды и минуты; здесь
// страница живёт в FAST_CLOCK_SCALE раз быстрее, и настоящий код с настоящими числами проверяется за доли секунды.
//
// Заминка машины в эти часы не попадает: за один настоящий такт время уходит вперёд не больше чем на STEP_MS, а таймеры
// срабатывают строго по порядку, каждый в свой срок. Иначе замок под чужой нагрузкой краснел бы сам: 250 мс, на которые
// отвлёкся процессор, — это 5 с ускоренного времени. Чем занятее машина, тем медленнее часы, а не тем неточнее.
//
// Только для тестов; вернуть глобалы обязан тот, кто ускорил (`restore`).

import { noteCpuBusy } from './patient-timer'

export const FAST_CLOCK_SCALE = 20
/** Больше этого ускоренное время за один такт не проходит (меньше порога опоздания LATE_WAKE_MS). */
const STEP_MS = 250

/** Предел bun на один такой тест: на занятой машине часы идут медленнее, и обычных 5 с может не хватить. */
export const FAST_CLOCK_TEST_MS = 60_000

export interface FastClock {
  /** Пауза на ускоренных часах. */
  readonly sleep: (aMs: number) => Promise<void>
  /** Столько на машине нет свободного процессора; раз в секунду об этом говорит `aReport` (сервер). */
  readonly starve: (aMs: number, aReport?: (aMs: number) => void) => Promise<void>
  /** Сколько таймеров заведено и ждёт. */
  readonly pending: () => number
  readonly restore: () => void
}

interface FastTimer {
  readonly at: number
  readonly fn: () => void
}

/** `date` — ускорить и `Date.now` (по умолчанию нет: им меряют терпение сами тесты). */
export function installFastClock(aOptions: { readonly date?: boolean } = {}): FastClock {
  const globals = globalThis as unknown as { setTimeout: unknown; clearTimeout: unknown }
  const realSetTimeout = globalThis.setTimeout
  const realClearTimeout = globalThis.clearTimeout
  const realNow = performance.now
  const realDateNow = Date.now
  const from = realNow.call(performance)
  const dateFrom = realDateNow()
  const timers = new Set<FastTimer>()
  let elapsed = 0
  /** Прошедшее, но ещё не разобранное: между двумя таймерами одного такта обещания успевают выполниться. */
  let owed = 0
  let tickedAt = from
  let running = true

  const schedule = (aFn: () => void, aMs = 0): FastTimer => {
    const timer = { at: elapsed + Math.max(0, aMs), fn: aFn }
    timers.add(timer)
    return timer
  }
  const tick = (): void => {
    if (!running) return
    const now = realNow.call(performance)
    owed = Math.min(owed + (now - tickedAt) * FAST_CLOCK_SCALE, STEP_MS)
    tickedAt = now
    let next: FastTimer | null = null
    for (const timer of timers) if (next === null || timer.at < next.at) next = timer
    if (next === null || next.at > elapsed + owed) {
      elapsed += owed
      owed = 0
      realSetTimeout(tick, 1)
      return
    }
    owed -= Math.max(0, next.at - elapsed)
    elapsed = Math.max(elapsed, next.at)
    timers.delete(next)
    realSetTimeout(tick, 0)
    next.fn()
  }

  performance.now = () => from + elapsed
  if (aOptions.date === true) Date.now = () => dateFrom + elapsed
  globals.setTimeout = schedule
  globals.clearTimeout = (aHandle: unknown): void => {
    // Таймер мог быть заведён и до ускорения.
    if (!timers.delete(aHandle as FastTimer)) realClearTimeout(aHandle as Parameters<typeof realClearTimeout>[0])
  }
  realSetTimeout(tick, 0)

  const sleep = (aMs: number): Promise<void> => new Promise((aResolve) => { schedule(aResolve, aMs) })
  return {
    sleep,
    starve: async (aMs, aReport = noteCpuBusy) => {
      for (let left = aMs; left > 0; left -= 1_000) {
        await sleep(1_000)
        aReport(1_000)
      }
    },
    pending: () => timers.size,
    restore: () => {
      running = false
      globals.setTimeout = realSetTimeout
      globals.clearTimeout = realClearTimeout
      performance.now = realNow
      Date.now = realDateNow
      // Кто-то ещё ждёт свой таймер — он сработает по настоящим часам.
      for (const timer of timers) realSetTimeout(timer.fn, (timer.at - elapsed) / FAST_CLOCK_SCALE)
      timers.clear()
    },
  }
}
