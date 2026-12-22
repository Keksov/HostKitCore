// load-aware-deadlines LAD2.1 (LAD-D8, F-0151): сторож простоя машины. Раз в CPU_IDLE_TICK_MS сверяет время простоя ядер;
// отрезок без простоя НИ НА ОДНОМ ядре — сообщение `ui_cpu_busy` всем страницам. Порога в признаке нет: простаивало хоть
// одно ядро — значит, готовому потоку было где работать.
//
// Молчит, когда простой был, и когда счётчики не работают (пусто, ядер стало другое число, время ядер не идёт вовсе):
// без данных таймеры страниц идут как обычные. Таймер процесс не держит.

import { cpus } from "node:os"

import type { UiCpuBusy } from "./ui-cpu-busy"

export const CPU_IDLE_TICK_MS = 1_000

/** Время ядра с начала работы машины, мс: простой и всё вместе. */
export interface CpuCoreTimes {
  readonly idle: number
  readonly total: number
}

const readCores = (): readonly CpuCoreTimes[] =>
  // Числа берутся сразу: в Bun `os.cpus()` ленивый, и отложенное чтение вернуло бы время ЧТЕНИЯ, а не вызова.
  cpus().map(({ times }) => ({ idle: times.idle, total: times.idle + times.user + times.sys + times.nice + times.irq }))

/** Не простаивало ни одно ядро. Счётчики не идут или не сопоставимы — `false`: данных нет. */
export const noIdleBetween = (aBefore: readonly CpuCoreTimes[], aAfter: readonly CpuCoreTimes[]): boolean =>
  aAfter.length > 0 &&
  aBefore.length === aAfter.length &&
  aAfter.every((aCore, aIndex) => {
    const before = aBefore[aIndex]
    return before !== undefined && aCore.total > before.total && aCore.idle === before.idle
  })

/** Вопрос «простаивало ли хоть одно ядро с прошлого вопроса» — для сроков; `true` — не простаивало ни одно. */
export const createNoIdleProbe = (aRead: () => readonly CpuCoreTimes[] = readCores): (() => boolean) => {
  let before = aRead()
  return () => {
    const after = aRead()
    const starved = noIdleBetween(before, after)
    before = after
    return starved
  }
}

export interface CpuIdleWatchOptions {
  readonly publish: (aEvent: UiCpuBusy) => void
  readonly readCores?: () => readonly CpuCoreTimes[]
  readonly now?: () => number
}

/** Один шаг сторожа на вызов; отдельно от таймера, чтобы проверялся без ожидания. */
export const createCpuIdleWatch = (aOptions: CpuIdleWatchOptions): (() => void) => {
  const now = aOptions.now ?? (() => performance.now())
  const read = (): readonly CpuCoreTimes[] => {
    try {
      return (aOptions.readCores ?? readCores)()
    } catch {
      return []
    }
  }
  let before = read()
  let beforeAt = now()
  return () => {
    const after = read()
    const at = now()
    const busy = noIdleBetween(before, after)
    const ms = Math.round(at - beforeAt)
    before = after
    beforeAt = at
    if (busy) aOptions.publish({ type: "ui_cpu_busy", ms })
  }
}

/** Поставить сторожа; возвращает снятие. */
export const startCpuIdleWatch = (aPublish: (aEvent: UiCpuBusy) => void): (() => void) => {
  const timer = setInterval(createCpuIdleWatch({ publish: aPublish }), CPU_IDLE_TICK_MS)
  timer.unref()
  return () => clearInterval(timer)
}
