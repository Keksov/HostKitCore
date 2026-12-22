// load-aware-deadlines LAD2.1 (LAD-D1, LAD-D2, LAD-D8): терпеливый таймер страницы. Как `setTimeout`, но время, когда на
// машине не было свободного процессора, в срок не идёт.
//
// Откуда известно. Сервер присылает `ui_cpu_busy` за каждую секунду без простоя (HostKitCore/server/cpu-idle-watch.ts),
// транспорт складывает её сюда (`noteCpuBusy`). Когда срок вышел, таймер смотрит, сколько такого времени набралось, и ждёт
// ещё столько же. Сервер молчит (связи нет, старая сборка) — таймер обычный: защита от мёртвого соединения не слабеет
// (LAD-D6).
//
// Опоздавшее срабатывание. Стояла сама страница: просроченный таймер и уже пришедший ответ готовы одновременно, и таймер
// может оказаться первым. Поэтому опоздавший больше чем на LATE_WAKE_MS даёт странице ещё столько же и только потом
// срабатывает.
//
// Один таймер на весь срок, а не цепочка коротких: цепочку в скрытом окне Chromium будит раз в минуту.
// `setTimeout`/`clearTimeout` берутся в момент вызова — тесты их подменяют.

export const LATE_WAKE_MS = 1_000

let busyTotalMs = 0

/** Транспорт: сервер сообщил об отрезке без свободного процессора. */
export function noteCpuBusy(aMs: number): void {
  if (Number.isFinite(aMs) && aMs > 0) busyTotalMs += aMs
}

/** Сколько такого времени сервер насчитал с загрузки страницы, мс. Для сроков, которые сверяются с часами сами. */
export function cpuBusyMs(): number {
  return busyTotalMs
}

/** Часы для сроков, которые сверяются сами (опросом): стоят, пока на машине нет свободного процессора. */
export function patientNow(): number {
  return performance.now() - busyTotalMs
}

/** Дождаться `aWork` (и отказа тоже), но не дольше терпеливого срока; `false` — срок вышел раньше. */
export function settledWithin(aWork: Promise<unknown>, aMs: number): Promise<boolean> {
  return new Promise((aResolve) => {
    const cancel = startPatientTimer(() => aResolve(false), aMs)
    const settled = (): void => {
      cancel()
      aResolve(true)
    }
    aWork.then(settled, settled)
  })
}

/**
 * Завести срок `aMs`; возвращает снятие. `aFn` зовётся один раз. `aOnHeld` — тоже не больше раза: обычный срок вышел,
 * но процессора не хватало, и ожидание продлено (тому, кто хочет сказать об этом человеку).
 */
export function startPatientTimer(aFn: () => void, aMs: number, aOnHeld?: () => void): () => void {
  let forgivenMs = busyTotalMs
  let held = false
  let handle: ReturnType<typeof setTimeout> | null = null

  const arm = (aDelayMs: number): void => {
    const dueAt = performance.now() + aDelayMs
    handle = setTimeout(() => {
      handle = null
      const owedMs = busyTotalMs - forgivenMs
      if (owedMs > 0) {
        forgivenMs += owedMs
        arm(owedMs)
        if (!held) {
          held = true
          aOnHeld?.()
        }
      } else if (performance.now() - dueAt > LATE_WAKE_MS) {
        arm(LATE_WAKE_MS)
      } else {
        aFn()
      }
    }, aDelayMs)
  }
  arm(aMs)

  return () => {
    if (handle !== null) clearTimeout(handle)
    handle = null
  }
}
