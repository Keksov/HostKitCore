// load-aware-deadlines LAD2.5: ускоренные часы для замков на терпеливые сроки. Сроки в коде — секунды и минуты; здесь
// страница живёт в FAST_CLOCK_SCALE раз быстрее, и настоящий код с настоящими числами проверяется за доли секунды.
// Только для тестов; вернуть глобалы обязан тот, кто ускорил (`restore`).

import { noteCpuBusy } from './patient-timer'

export const FAST_CLOCK_SCALE = 20

export interface FastClock {
  /** Пауза на ускоренных часах. */
  readonly sleep: (aMs: number) => Promise<void>
  /** Столько на машине нет свободного процессора; раз в секунду об этом говорит `aReport` (сервер). */
  readonly starve: (aMs: number, aReport?: (aMs: number) => void) => Promise<void>
  readonly restore: () => void
}

/** `date` — ускорить и `Date.now` (по умолчанию нет: им меряют терпение сами тесты). */
export function installFastClock(aOptions: { readonly date?: boolean } = {}): FastClock {
  const realSetTimeout = globalThis.setTimeout
  const realNow = performance.now
  const realDateNow = Date.now
  const from = realNow.call(performance)
  const dateFrom = realDateNow()
  const virtual = (): number => (realNow.call(performance) - from) * FAST_CLOCK_SCALE
  performance.now = () => from + virtual()
  if (aOptions.date === true) Date.now = () => dateFrom + virtual()
  ;(globalThis as { setTimeout: unknown }).setTimeout = (aFn: () => void, aMs = 0): unknown => realSetTimeout(aFn, aMs / FAST_CLOCK_SCALE)
  const sleep = (aMs: number): Promise<void> => new Promise((aResolve) => { realSetTimeout(aResolve, aMs / FAST_CLOCK_SCALE) })
  return {
    sleep,
    starve: async (aMs, aReport = noteCpuBusy) => {
      const until = performance.now() + aMs
      for (let last = performance.now(); last < until;) {
        await sleep(1_000)
        const at = performance.now()
        aReport(at - last)
        last = at
      }
    },
    restore: () => {
      globalThis.setTimeout = realSetTimeout
      performance.now = realNow
      Date.now = realDateNow
    },
  }
}
