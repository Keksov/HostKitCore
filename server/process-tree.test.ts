// linux-macos LMX6.2 (LMX-D15): после гашения дерева не остаётся ни одного потомка. На настоящих процессах той системы, где
// идёт прогон: корень → ребёнок → внук, и ещё один ребёнок.
import { spawn } from "node:child_process"
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { afterAll, describe, expect, test } from "bun:test"

import { descendantsOf, killProcessTree, killProcessTreeSync } from "./process-tree.ts"

const dir = mkdtempSync(join(tmpdir(), "lmx62-tree-"))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

/** Процесс, который завёл себе детей по списку глубин, записал свой PID и живёт, пока не погасят. */
const script = join(dir, "node.js")
writeFileSync(script, `
const { spawn } = require("node:child_process"), { writeFileSync } = require("node:fs"), { join } = require("node:path")
const depth = Number(process.argv[2])
for (let i = 0; i < (depth === 2 ? 2 : depth); i += 1) spawn(process.execPath, [__filename, String(depth - 1 - i)], { stdio: "ignore" })
writeFileSync(join(process.argv[3] ?? process.env.PIDS, String(process.pid)), "")
setInterval(() => {}, 1 << 30)
`)

/** Жив ли процесс; зомби, которого ещё не забрал родитель, — не жив. */
const alive = (aPid: number): boolean => {
  if (process.platform === "linux") {
    try {
      return !/^State:\s+[ZX]/mu.test(readFileSync(`/proc/${aPid}/status`, "utf8"))
    } catch {
      return false
    }
  }
  try {
    process.kill(aPid, 0)
    return true
  } catch {
    return false
  }
}

const until = async (aCheck: () => boolean): Promise<boolean> => {
  for (let i = 0; i < 200 && !aCheck(); i += 1) await Bun.sleep(50)
  return aCheck()
}

describe("гашение дерева процессов", () => {
  for (const [name, kill] of [["killProcessTree", killProcessTree], ["killProcessTreeSync", killProcessTreeSync]] as const) {
    test(`${name}: корень, оба ребёнка и внук мертвы`, async () => {
      const pids = mkdtempSync(join(dir, "pids-"))
      const root = spawn(process.execPath, [script, "2"], { stdio: "ignore", env: { ...process.env, PIDS: pids }, windowsHide: true })
      expect(await until(() => readdirSync(pids).length === 4)).toBe(true)
      const all = readdirSync(pids).map(Number)
      expect(all).toContain(root.pid!)
      expect(all.map(alive)).toEqual([true, true, true, true])
      await kill(root.pid!)
      expect(await until(() => !all.some(alive))).toBe(true)
    }, 30_000)
  }

  test("PID, которого нет, — не отказ", async () => {
    await killProcessTree(2 ** 22 - 3)
  })
})

test("обход таблицы: только свои потомки, на любой глубине; чужие и сам корень — нет", () => {
  const table = "    1     0\n   10     1\n   11    10\n   12    11\n   13    10\n   20     1\n   21    20\nмусор\n"
  expect(descendantsOf(table, 10)).toEqual([11, 13, 12])
  expect(descendantsOf(table, 21)).toEqual([])
  expect(descendantsOf("", 10)).toEqual([])
})
