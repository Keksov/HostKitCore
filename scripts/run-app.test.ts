// linux-macos LMX6.9 (LMX-D3, QA-I147): `bun run app` — когда собирать интерфейс, чем открыть браузер, отказ на занятом порту.
import { afterAll, describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs"
import { createServer } from "node:net"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { browserCommand, staleBuildReason, uiSourceDirs } from "./run-app"

const workspace = mkdtempSync(join(tmpdir(), "run-app-"))
afterAll(() => { rmSync(workspace, { recursive: true, force: true }) })

const put = (aPath: string, aSecond: number): string => {
  const path = join(workspace, aPath)
  mkdirSync(join(path, ".."), { recursive: true })
  writeFileSync(path, "x")
  utimesSync(path, aSecond, aSecond)
  return path
}

describe("bun run app", () => {
  test("исходники страницы — свой ui и ui общих репозиториев, но не другого хоста и не папки без git", () => {
    for (const repo of ["Host", "Other", "Kit", "SharedPasCore"]) mkdirSync(join(workspace, repo, ".git"), { recursive: true })
    for (const dir of ["Host/ui", "Other/ui", "Kit/ui", "Stray/ui", "SharedPasCore/ts"]) mkdirSync(join(workspace, dir), { recursive: true })
    expect([...uiSourceDirs(workspace, "Host", ["Host", "Other"])].sort()).toEqual(
      [join(workspace, "Host", "ui"), join(workspace, "Kit", "ui"), join(workspace, "SharedPasCore", "ts")])
  })

  test("сборка нужна, когда её нет или исходник новее; тесты, сборка и пакеты не в счёт", () => {
    const dirs = [join(workspace, "Host", "ui"), join(workspace, "Kit", "ui")]
    const index = join(workspace, "Host", "server", "public", "index.html")
    expect(staleBuildReason(index, dirs)).toBe("no build yet")
    put("Host/server/public/index.html", 1000)
    put("Host/ui/src/a.ts", 900)
    put("Host/ui/src/a.test.ts", 2000)
    put("Host/ui/dist/b.js", 2000)
    put("Host/ui/node_modules/c/c.js", 2000)
    put("Host/ui/.quasar/d.js", 2000)
    expect(staleBuildReason(index, dirs)).toBeNull()
    put("Kit/ui/panel/P.vue", 1001)
    expect(staleBuildReason(index, dirs)).toContain(join("Kit", "ui"))
  })

  test("браузер открывает система", () => {
    expect(browserCommand("linux", "http://localhost:1/")).toEqual(["xdg-open", "http://localhost:1/"])
    expect(browserCommand("darwin", "http://localhost:1/")).toEqual(["open", "http://localhost:1/"])
    expect(browserCommand("win32", "http://localhost:1/")).toEqual(["cmd.exe", "/c", "start", "", "http://localhost:1/"])
  })

  test("занятый порт — отказ с кодом 1, второго сервера нет", async () => {
    const holder = createServer()
    const port = await new Promise<number>((aResolve) => {
      holder.listen(0, "127.0.0.1", () => { aResolve((holder.address() as { port: number }).port) })
    })
    try {
      const serverDir = join(workspace, "Host", "server")
      const run = Bun.spawn([process.execPath, "run", join(import.meta.dir, "run-app.ts"), "--default-port", String(port)], {
        cwd: serverDir, stdout: "pipe", stderr: "pipe", windowsHide: true, env: { ...process.env, PORT: "", HK_NO_BROWSER: "1" },
      })
      expect(await run.exited).toBe(1)
      expect(await new Response(run.stdout).text()).toContain(`Port ${port} is taken`)
    } finally {
      holder.close()
    }
  })
})
