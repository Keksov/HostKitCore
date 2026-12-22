// load-aware-deadlines LAD2.5: отсоединённый помощник ручки `restart-bun` (`admin.ts`) —
// `<bun> restart-after-exit.ts <pid старого сервера> <entry>` в каталоге сервера. Ждёт, пока старый выйдет, и запускает
// новый. Срока у ожидания нет нарочно: пока старый жив, порт занят, и второй сервер всё равно не поднимется.

import { spawn } from "node:child_process"

const POLL_MS = 100

const isAlive = (aPid: number): boolean => {
  try {
    process.kill(aPid, 0)
    return true
  } catch (error) {
    // Нет прав — процесс есть.
    return (error as { code?: unknown }).code === "EPERM"
  }
}

if (import.meta.main) {
  const pid = Number(process.argv[2])
  const entry = process.argv[3]
  if (!Number.isInteger(pid) || pid <= 0 || entry === undefined) throw new Error("restart-after-exit.ts <pid> <entry>")
  while (isAlive(pid)) await Bun.sleep(POLL_MS)
  spawn(process.execPath, ["run", entry], { detached: true, stdio: "ignore", windowsHide: true }).unref()
}
