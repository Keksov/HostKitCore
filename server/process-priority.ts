// light-routes-load LRL2.2 (LRL-D9, владелец 2026-12-17; F-0148): процесс сервера хоста — класс «ВЫШЕ ОБЫЧНОГО».
//
// Зачем. Лёгкие маршруты (`/api/projects` и соседи) под тремя рендерами в файл шли по 11–49 с: рендеры Gnaural.exe
// обычного класса брали ~12 из 16 ЦП, и любая посторонняя нагрузка обычного приоритета (Defender, порождение
// процессов, программы владельца) ставила в очередь на процессор всё обычного класса — сервер Bun тоже (замер LRL1.1:
// очередь ЦП 100–212). Понижать рендеры нельзя: «ниже обычного» под такой нагрузкой голодает > 10 с, детектор застоя
// (SLW-D9) гасит рендер и запускает с нуля, и он не кончается никогда (замер LRL-D8: 5 из 5 прогонов). Поэтому
// поднимается тот, кто должен отвечать быстро, — сервер.
//
// Дети НЕ наследуют повышение: на Windows процесс без явного класса рождается NORMAL, если класс родителя не IDLE и не
// BELOW_NORMAL (CreateProcess, dwCreationFlags). Замерено 2026-12-17: сервер −7 (ABOVE_NORMAL), его дочерние через
// `Bun.spawn`, `node:child_process` и `cmd` — 0 (NORMAL). Значит рендеры (их уровни ставит пропуск, ET4.3), живой движок
// (`--server`) и воркер спектра остаются обычными без единой строки кода; замок — `process-priority.test.ts`.
//
// Только Windows (план linux-macos, LMX7.3). В Linux и macOS приоритет процесса дети НАСЛЕДУЮТ: там повышение досталось
// бы и рендерам, а без прав администратора ОС его и не даёт (EACCES на ВМ и на маке).
//
// Отказ ОС (политика, права) сервер не роняет: строка в вывод, сервер работает обычным классом, как до LRL2.2.

import { constants, setPriority as osSetPriority } from "node:os"

/** Класс процесса сервера хоста: на Windows PRIORITY_ABOVE_NORMAL (−7) — ABOVE_NORMAL_PRIORITY_CLASS (libuv). */
export const HOST_SERVER_PRIORITY = constants.priority.PRIORITY_ABOVE_NORMAL

export interface RaiseServerPriorityDeps {
  /** `os.setPriority`; PID 0 — текущий процесс. */
  readonly setPriority?: (aPid: number, aPriority: number) => void
  readonly log?: (aLine: string) => void
  readonly platform?: NodeJS.Platform
}

/** Поднять текущий процесс до «выше обычного». `true` — поднят; `false` — не Windows либо ОС отказала (строка в вывод). */
export const raiseServerPriority = (aDeps: RaiseServerPriorityDeps = {}): boolean => {
  if ((aDeps.platform ?? process.platform) !== "win32") return false
  const setPriority = aDeps.setPriority ?? osSetPriority
  const log = aDeps.log ?? ((aLine: string) => console.log(aLine))
  try {
    setPriority(0, HOST_SERVER_PRIORITY)
    log("[host] приоритет процесса сервера: выше обычного (LRL-D9)")
    return true
  } catch (aError) {
    log(`[host] приоритет процесса сервера не поднят — остаётся обычным: ${aError instanceof Error ? aError.message : String(aError)}`)
    return false
  }
}
