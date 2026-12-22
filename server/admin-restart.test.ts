// load-aware-deadlines LAD2.5: «перезапустить bun» — настоящие процессы. Старый сервер убирается дольше прежних двух секунд
// (модуль гасит звук и рендеры; на занятой машине это небыстро) — новый обязан дождаться его и подняться на том же порту.
// Прежде он стартовал по часам, находил порт занятым, и приложение оставалось без сервера.

import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { expect, test } from "bun:test"

const DISPOSE_MS = 3_000

const freePort = (): number => {
  const probe = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response() })
  const port = probe.port!
  probe.stop(true)
  return port
}

test("restart-bun: старый убирается 3 с — новый сервер отвечает на том же порту", async () => {
  const dir = await mkdtemp(join(tmpdir(), "hostkit-restart-"))
  const port = freePort()
  const url = `http://127.0.0.1:${port}`
  /** PID отвечающего сервера; `null` — порт молчит. */
  const pidOf = async (): Promise<number | null> => {
    try {
      return Number(await (await fetch(`${url}/api/pid`)).text())
    } catch {
      return null
    }
  }
  const waitForPid = async (aOther: number | null, aMs: number): Promise<number | null> => {
    for (const until = Date.now() + aMs; Date.now() < until; await Bun.sleep(50)) {
      const pid = await pidOf()
      if (pid !== null && pid !== aOther) return pid
    }
    return null
  }
  await writeFile(join(dir, "host.ts"), `
import { startHostServer } from ${JSON.stringify(join(import.meta.dir, "start.ts"))}
const dir = import.meta.dir
startHostServer({
  port: ${port}, idleTimeout: 0, publicDir: dir, diagnosticsDir: dir,
  admin: { uiDir: dir, restart: { cwd: dir, entry: "host.ts" } },
  modules: [{
    name: "slow",
    fetch: (aRequest) => new URL(aRequest.url).pathname === "/api/pid" ? new Response(String(process.pid)) : null,
    dispose: () => Bun.sleep(${DISPOSE_MS}),
  }],
})
`)
  const pids: number[] = []
  try {
    const old = Bun.spawn([process.execPath, "run", "host.ts"], { cwd: dir, stdio: ["ignore", "ignore", "ignore"] })
    pids.push(old.pid)
    expect(await waitForPid(null, 15_000)).toBe(old.pid)
    expect((await fetch(`${url}/api/admin/bun-actions/restart-bun`, { method: "POST" })).status).toBe(202)

    const fresh = await waitForPid(old.pid, 20_000)
    if (fresh !== null) pids.push(fresh)
    expect(await old.exited).toBe(0)
    expect(fresh).not.toBeNull()
  } finally {
    for (const pid of pids) try { process.kill(pid) } catch { /* уже вышел */ }
    await Bun.sleep(200)
    await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
  }
}, 45_000)
