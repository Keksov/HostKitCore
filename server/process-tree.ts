// linux-macos LMX6.2 (LMX-D15): погасить процесс ВМЕСТЕ с его потомками. Одно место для наблюдателя (dev-watch.ts), рендеров
// (GnauralCore/server/render-pass.ts) и uitest — тот идёт под node, поэтому модуль — лист: без Bun, с одними node:*.
//
// Windows — `taskkill /T /F`. Linux и macOS такого не умеют: SIGKILL одному процессу оставляет его детей жить, а группу
// процессов завести нельзя, не отрезав сервер от терминала (setsid), и Ctrl+C до него больше не дошёл бы. Поэтому дерево
// обходится по родителям (`ps`). Процесс сначала ОСТАНАВЛИВАЕТСЯ (SIGSTOP): остановленный новых детей не заведёт, и обход,
// повторённый до тех пор, пока он ничего нового не находит, видит всех. Дальше — SIGKILL всем.
//
// Чего обход не видит: потомка, чей родитель внутри дерева уже умер, — система отдала его другому.
import { spawn, spawnSync } from "node:child_process"

/** Потомки aRoot (без него самого) по строкам `pid ppid`; родитель всегда раньше ребёнка. */
export const descendantsOf = (aTable: string, aRoot: number): readonly number[] => {
  const children = new Map<number, number[]>()
  for (const line of aTable.split("\n")) {
    const [pid, parent] = line.trim().split(/\s+/u).map(Number)
    if (!Number.isInteger(pid) || !Number.isInteger(parent) || pid === parent) continue
    children.set(parent!, [...(children.get(parent!) ?? []), pid!])
  }
  const found: number[] = []
  const queue = [aRoot]
  for (let pid = queue.shift(); pid !== undefined; pid = queue.shift()) {
    const next = (children.get(pid) ?? []).filter((aChild) => aChild !== aRoot && !found.includes(aChild))
    found.push(...next)
    queue.push(...next)
  }
  return found
}

const signal = (aPid: number, aSignal: NodeJS.Signals): void => {
  try {
    process.kill(aPid, aSignal)
  } catch {
    // уже вышел
  }
}

const killPosix = (aPid: number): void => {
  const stopped = new Set<number>()
  const stop = (aNext: number): void => {
    stopped.add(aNext)
    signal(aNext, "SIGSTOP")
  }
  stop(aPid)
  // Предел — на случай, если `ps` нет: тогда гасим хотя бы сам процесс, как раньше.
  for (let round = 0; round < 20; round += 1) {
    const table = spawnSync("ps", ["-A", "-o", "pid=,ppid="], { encoding: "utf8" }).stdout ?? ""
    const fresh = descendantsOf(table, aPid).filter((aFound) => !stopped.has(aFound))
    if (fresh.length === 0) break
    fresh.forEach(stop)
  }
  for (const pid of [...stopped].reverse()) signal(pid, "SIGKILL")
}

const taskkill = (aPid: number): [string, string[]] => ["taskkill", ["/PID", String(aPid), "/T", "/F"]]

export const killProcessTree = (aPid: number): Promise<void> => {
  if (process.platform !== "win32") {
    killPosix(aPid)
    return Promise.resolve()
  }
  return new Promise((aResolve) => {
    const killer = spawn(...taskkill(aPid), { stdio: "ignore", windowsHide: true })
    killer.once("error", () => aResolve())
    killer.once("close", () => aResolve())
  })
}

/** То же для обработчика `process.on("exit")`, где ждать уже нельзя. */
export const killProcessTreeSync = (aPid: number): void => {
  if (process.platform === "win32") spawnSync(...taskkill(aPid), { stdio: "ignore", windowsHide: true })
  else killPosix(aPid)
}
