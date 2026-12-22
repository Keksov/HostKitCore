// load-aware-deadlines LAD2.1 (LAD-D1, LAD-D6, LAD-D8): терпеливый таймер страницы.
//
// Запирается: без сообщений сервера — обычный `setTimeout`; время без свободного процессора в срок не идёт и складывается;
// такое время ДО начала срока его не продлевает; опоздавшее срабатывание даёт странице секунду; снятый не срабатывает.
// Часы и таймеры подставные; модуль берёт их из глобалов в момент вызова.

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'

import { cpuBusyMs, LATE_WAKE_MS, noteCpuBusy, patientNow, settledWithin, startPatientTimer } from './patient-timer'

const realSetTimeout = globalThis.setTimeout
const realClearTimeout = globalThis.clearTimeout
const realNow = performance.now
let at = 0
let timer: { readonly due: number; readonly fn: () => void } | null = null

beforeEach(() => {
  at = 0
  timer = null
  ;(globalThis as { setTimeout: unknown }).setTimeout = (aFn: () => void, aMs: number): unknown => (timer = { due: at + aMs, fn: aFn })
  ;(globalThis as { clearTimeout: unknown }).clearTimeout = (): void => { timer = null }
  performance.now = () => at
})

afterEach(() => {
  globalThis.setTimeout = realSetTimeout
  globalThis.clearTimeout = realClearTimeout
  performance.now = realNow
})

const fire = (): void => {
  const current = timer
  timer = null
  current?.fn()
}

/** Идёт время; `aBusy` — каждую секунду сервер сообщает, что простоя не было. */
const run = (aSeconds: number, aBusy: boolean): void => {
  for (let i = 0; i < aSeconds; i += 1) {
    const end = at + 1_000
    while (timer !== null && timer.due <= end) {
      at = timer.due
      fire()
    }
    at = end
    if (aBusy) noteCpuBusy(1_000)
  }
}

const start = (aMs: number) => {
  const fired: number[] = []
  const held: number[] = []
  const cancel = startPatientTimer(() => fired.push(at), aMs, () => held.push(at))
  return { fired, held, cancel }
}

describe('LAD2.1: терпеливый таймер', () => {
  test('сервер молчит — срок обычный, один раз', () => {
    const { fired, held } = start(10_000)
    run(60, false)
    expect(fired).toEqual([10_000])
    expect(held).toEqual([])
  })

  test('процессора не было 40 с — срок досчитан после них', () => {
    const { fired, held } = start(10_000)
    run(5, false)
    run(40, true)
    expect(fired).toEqual([])
    expect(held).toEqual([10_000]) // обычный срок вышел — сказано один раз
    run(60, false)
    expect(fired).toEqual([50_000])
  })

  test('занятые секунды до начала срока его не продлевают', () => {
    run(30, true)
    const { fired } = start(3_000)
    run(10, false)
    expect(fired).toEqual([33_000])
  })

  test('негодные числа сервера не складываются', () => {
    const before = cpuBusyMs()
    noteCpuBusy(Number.NaN)
    noteCpuBusy(-5)
    noteCpuBusy(undefined as unknown as number)
    expect(cpuBusyMs()).toBe(before)
  })

  test('страница стояла: просроченный таймер даёт ей ещё секунду', () => {
    const { fired } = start(10_000)
    at = 40_000
    fire()
    expect(fired).toEqual([])
    run(5, false)
    expect(fired).toEqual([40_000 + LATE_WAKE_MS])
  })

  test('снятый не срабатывает', () => {
    const { fired, cancel } = start(10_000)
    run(5, true)
    run(6, false)
    cancel()
    expect(timer).toBeNull()
    run(60, false)
    expect(fired).toEqual([])
  })
})

describe('LAD2.5: часы и ожидание поверх таймера', () => {
  test('часы для опроса стоят, пока процессора нет', () => {
    const from = patientNow()
    run(5, false)
    expect(patientNow() - from).toBe(5_000)
    run(40, true)
    expect(patientNow() - from).toBe(5_000)
  })

  test('работа кончилась — успехом или отказом — ждать перестали, таймер снят', async () => {
    expect(await settledWithin(Promise.resolve(1), 5_000)).toBe(true)
    expect(timer).toBeNull()
    expect(await settledWithin(Promise.reject(new Error('отказ')), 5_000)).toBe(true)
    expect(timer).toBeNull()
  })

  test('не кончилась — ждём срок, но не то время, когда процессора не было', async () => {
    let outcome: boolean | null = null
    void settledWithin(new Promise(() => undefined), 5_000).then((aSettled) => { outcome = aSettled })
    run(30, true)
    await Promise.resolve()
    expect(outcome).toBeNull()
    run(6, false)
    await Promise.resolve()
    expect(outcome).toBe(false as unknown as null)
  })
})
