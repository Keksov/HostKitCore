// load-aware-deadlines LAD2.1 (LAD-D8, F-0151): какие процессы прямо сейчас ЖДУТ ПРОЦЕССОР.
//
// Зачем. Сервер судит о зависании по молчанию процесса. Молчит и зависший, и исправный, которому не дают процессор;
// второго гасить нельзя (QA-I122). Различает их состояние потоков: у голодающего хоть один поток ГОТОВ работать и стоит
// в очереди (Ready / DeferredReady), у зависшего все потоки чего-то ждут. Замер LAD1.2: 0 ошибок на 88 снимках застоя;
// «был ли на машине простой» ошибался 66 раз — процесс, прибитый к занятому ядру, голодает и на свободной машине.
//
// Как. Один вызов NtQuerySystemInformation (класс 5) отдаёт все процессы с потоками; прав администратора не надо, ~10 мс
// на снимок. Поэтому снимок общий: спросившие в пределах SNAPSHOT_REUSE_MS получают один и тот же.
//
// Нет данных — `null`: не Windows, не 64-битный процесс, отказ ОС. Тогда сроки идут как обычные часы — прежнее поведение,
// а не вечное ожидание.

import { createRequire } from "node:module"

/** Соседние вопросы (несколько рендеров, воркер) отвечаются одним снимком. */
const SNAPSHOT_REUSE_MS = 200

/** PID процессов, у которых хоть один поток готов и ждёт процессор; `null` — узнать не удалось. */
export type CpuWaiters = () => ReadonlySet<number> | null

const SYSTEM_PROCESS_INFORMATION = 5
const STATUS_INFO_LENGTH_MISMATCH = 0xc0000004
// SYSTEM_PROCESS_INFORMATION и SYSTEM_THREAD_INFORMATION, 64 бита.
const PROCESS_THREAD_COUNT = 0x04
const PROCESS_PID = 0x50
const PROCESS_HEADER_SIZE = 0x100
const THREAD_SIZE = 0x50
const THREAD_STATE = 0x44
const STATE_READY = 1
const STATE_DEFERRED_READY = 7

/** Разбор ответа ядра: PID процессов с готовым к работе потоком. PID 0 — простой системы, его «потоки» не в счёт. */
export const parseCpuWaiters = (aBuffer: Buffer): ReadonlySet<number> => {
  const waiters = new Set<number>()
  let at = 0
  for (;;) {
    const next = aBuffer.readUInt32LE(at)
    const count = aBuffer.readUInt32LE(at + PROCESS_THREAD_COUNT)
    const pid = Number(aBuffer.readBigUInt64LE(at + PROCESS_PID))
    if (pid !== 0) {
      for (let i = 0; i < count; i += 1) {
        const state = aBuffer.readUInt32LE(at + PROCESS_HEADER_SIZE + i * THREAD_SIZE + THREAD_STATE)
        if (state === STATE_READY || state === STATE_DEFERRED_READY) {
          waiters.add(pid)
          break
        }
      }
    }
    if (next === 0) return waiters
    at += next
  }
}

const createWindowsSnapshot = (): CpuWaiters => {
  // `bun:ffi` берётся здесь, а не импортом наверху: модуль обязан грузиться и там, где его нет.
  const { dlopen, FFIType, ptr } = createRequire(import.meta.url)("bun:ffi") as typeof import("bun:ffi")
  const ntdll = dlopen("ntdll.dll", {
    NtQuerySystemInformation: { args: [FFIType.i32, FFIType.ptr, FFIType.u32, FFIType.ptr], returns: FFIType.i32 },
  })
  let buffer = Buffer.alloc(2 * 1024 * 1024)
  const needed = Buffer.alloc(4)
  return () => {
    // Список растёт между двумя вызовами — берём с запасом и пробуем ещё.
    for (let i = 0; i < 4; i += 1) {
      const status = ntdll.symbols.NtQuerySystemInformation(SYSTEM_PROCESS_INFORMATION, ptr(buffer), buffer.length, ptr(needed)) >>> 0
      if (status === 0) return parseCpuWaiters(buffer)
      if (status !== STATUS_INFO_LENGTH_MISMATCH) return null
      buffer = Buffer.alloc(needed.readUInt32LE(0) * 2)
    }
    return null
  }
}

/** Общий источник: снимок не чаще раза в SNAPSHOT_REUSE_MS; сбой одного снимка — `null` только на это время. */
export const createCpuWaiters = (aSnapshot: CpuWaiters, aNow: () => number = () => performance.now()): CpuWaiters => {
  let last: { readonly at: number; readonly waiters: ReadonlySet<number> | null } | null = null
  return () => {
    const at = aNow()
    if (last !== null && at - last.at < SNAPSHOT_REUSE_MS) return last.waiters
    let waiters: ReadonlySet<number> | null = null
    try {
      waiters = aSnapshot()
    } catch {
      waiters = null
    }
    last = { at, waiters }
    return waiters
  }
}

let shared: CpuWaiters | null = null

/** Кто сейчас ждёт процессор — настоящий источник сервера. */
export const cpuWaiters: CpuWaiters = () => {
  if (shared === null) {
    let snapshot: CpuWaiters = () => null
    if (process.platform === "win32" && (process.arch === "x64" || process.arch === "arm64")) {
      try {
        snapshot = createWindowsSnapshot()
      } catch (aError) {
        console.warn(`[host] нехватку процессора узнать нельзя, сроки идут как обычные часы: ${aError instanceof Error ? aError.message : String(aError)}`)
      }
    }
    shared = createCpuWaiters(snapshot)
  }
  return shared()
}
