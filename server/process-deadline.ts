// load-aware-deadlines LAD2.1 (LAD-D1, LAD-D2, LAD-D8): срок ожидания ПРОЦЕССА, который считает только то время, когда
// процессу было на чём работать. Число срока — у вызывающего и прежнее; меняется ход времени, а не порог.
//
// Правило одного шага (`countedMs`):
//   * процесс ждал процессор — шаг не считается;
//   * тик опоздал больше чем на DEADLINE_TICK_MS — не считается: стоял сам сервер (или спала машина), ответ процесса мог
//     уже прийти, и судить его нечем;
//   * иначе — считается целиком. Нет данных о процессоре — тоже: прежние обычные часы.

import { cpuWaiters, type CpuWaiters } from "./process-cpu-wait"

/** Шаг часов: раз в столько спрашивается, ждёт ли процесс процессор. */
export const DEADLINE_TICK_MS = 1_000

/** Сколько из прошедшего отрезка засчитать в срок. `aPlannedMs` — на сколько был заведён таймер. */
export const countedMs = (aElapsedMs: number, aPlannedMs: number, aWaitedForCpu: boolean): number =>
  aWaitedForCpu || aElapsedMs - aPlannedMs > DEADLINE_TICK_MS ? 0 : aElapsedMs

export interface ProcessDeadlineOptions {
  /** PID процесса, которого ждут; `null` — неизвестен (подставной), часы обычные. */
  readonly pid: number | null
  readonly timeoutMs: number
  readonly onExpired: () => void
  /** Источник «кто ждёт процессор» (тесты); по умолчанию настоящий. */
  readonly waiters?: CpuWaiters
  readonly now?: () => number
  readonly setTimer?: (aFn: () => void, aMs: number) => unknown
  readonly clearTimer?: (aHandle: unknown) => void
}

/** Завести срок; возвращает снятие. По истечении `onExpired` зовётся один раз. */
export const startProcessDeadline = (aOptions: ProcessDeadlineOptions): (() => void) => {
  const waiters = aOptions.waiters ?? cpuWaiters
  const now = aOptions.now ?? (() => performance.now())
  const setTimer = aOptions.setTimer ?? ((aFn: () => void, aMs: number): unknown => setTimeout(aFn, aMs))
  const clearTimer = aOptions.clearTimer ?? ((aHandle: unknown): void => clearTimeout(aHandle as ReturnType<typeof setTimeout>))
  let left = aOptions.timeoutMs
  let handle: unknown = null

  const arm = (): void => {
    const planned = Math.min(DEADLINE_TICK_MS, left)
    const from = now()
    handle = setTimer(() => {
      handle = null
      const waited = aOptions.pid !== null && waiters()?.has(aOptions.pid) === true
      // Таймер вправе сработать на долю миллисекунды раньше — отрезок не короче заказанного.
      left -= countedMs(Math.max(now() - from, planned), planned, waited)
      if (left > 0) arm()
      else aOptions.onExpired()
    }, planned)
  }
  arm()

  return () => {
    if (handle !== null) clearTimer(handle)
    handle = null
  }
}
