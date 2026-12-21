// light-routes-load LRL2.2 (LRL-D11, F-0149): ловушка стоянки цикла событий сервера хоста.
//
// Зачем: под рецептом LRL1.1 цикл событий сервера в 2 прогонах из 26 вставал на 6–10 с — все запросы висели разом, а
// след сервера об этом молчал (стоящий цикл не пишет). Причина не найдена, событие редкое; ловушка ждёт его в обычной
// работе и отвечает на первый вопрос разбора: главный поток СЧИТАЛ (свой синхронный код, сборка мусора) или ЖДАЛ
// (синхронный вызов ОС, подкачка страниц, очередь к процессору).
//
// Как: таймер раз в LOOP_STALL_TICK_MS; тик, опоздавший больше чем на LOOP_STALL_THRESHOLD_MS, — одна строка в
// `loop-stall.log` каталога диагностики хоста и в вывод сервера. Время процессора — ГЛАВНОГО потока
// (`process.threadCpuUsage`): `process.cpuUsage` складывает и пул ввода-вывода, и потоки сборщика мусора; оно пишется
// рядом. Слово «считал» — процессор занял не меньше половины отрезка; числа в строке есть всегда.
//
// Читать строку с оглядкой: отрезок длиннее стоянки на один шаг таймера; сон машины (ноутбук закрыт) выглядит как
// «ждал» на всё время сна. Чистая инструментовка: сбой записи или счётчиков сервер не задевает, таймер процесс не держит.

import { appendFile, mkdir } from "node:fs/promises"
import { join } from "node:path"

export const LOOP_STALL_LOG_FILE_NAME = "loop-stall.log"
export const LOOP_STALL_TICK_MS = 200
export const LOOP_STALL_THRESHOLD_MS = 1_000

/** Счётчики на один миг: время — мс, page faults — штуки с начала процесса. */
export interface LoopStallSample {
  readonly at: number
  readonly threadUserMs: number
  readonly threadSystemMs: number
  readonly processCpuMs: number
  readonly pageFaults: number
}

const takeSample = (): LoopStallSample => {
  const thread = process.threadCpuUsage()
  const whole = process.cpuUsage()
  return {
    at: performance.now(),
    threadUserMs: thread.user / 1000,
    threadSystemMs: thread.system / 1000,
    processCpuMs: (whole.user + whole.system) / 1000,
    pageFaults: process.resourceUsage().majorPageFault,
  }
}

/** Строка о стоянке между двумя тиками, или `null` — тик опоздал не больше порога. */
export const loopStallLine = (aBefore: LoopStallSample, aAfter: LoopStallSample): string | null => {
  const span = aAfter.at - aBefore.at
  const stall = span - LOOP_STALL_TICK_MS
  if (stall <= LOOP_STALL_THRESHOLD_MS) return null
  const user = aAfter.threadUserMs - aBefore.threadUserMs
  const system = aAfter.threadSystemMs - aBefore.threadSystemMs
  const verdict = user + system >= span / 2 ? "считал" : "ждал"
  return (
    `цикл событий стоял ms=${Math.round(stall)} главный поток ${verdict}: user=${Math.round(user)} system=${Math.round(system)}` +
    ` процесс=${Math.round(aAfter.processCpuMs - aBefore.processCpuMs)} pageFaults=${aAfter.pageFaults - aBefore.pageFaults}`
  )
}

/** Поставить ловушку; возвращает снятие. Каталог — диагностики хоста (его `server/var`), создаётся при первой записи. */
export const startLoopStallTrap = (aDiagnosticsDir: string): (() => void) => {
  let before = takeSample()
  const timer = setInterval(() => {
    const after = takeSample()
    const stall = loopStallLine(before, after)
    before = after
    if (stall === null) return
    const memory = process.memoryUsage()
    const line = `${new Date().toISOString()} pid=${process.pid} ${stall} rssMB=${Math.round(memory.rss / 1048576)} heapMB=${Math.round(memory.heapUsed / 1048576)}`
    console.warn(`[host] ${line}`)
    void mkdir(aDiagnosticsDir, { recursive: true })
      .then(() => appendFile(join(aDiagnosticsDir, LOOP_STALL_LOG_FILE_NAME), `${line}\n`))
      .catch(() => undefined)
  }, LOOP_STALL_TICK_MS)
  timer.unref()
  return () => clearInterval(timer)
}
