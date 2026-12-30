// linux-macos LMX6.7 (LMX-D16, QA-I146): модификатор клиента — одна функция на все жесты и подписи.
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

import { assembleAppMessages } from './app-messages'
import { holdsModifier, modifierText } from './client-modifier'

const WORKSPACE = resolve(import.meta.dir, '..', '..', '..')
/** Колесо: ctrlKey там ставит и щипок трекпада, второго модификатора у него нет. */
const WHEEL_SITES = ['GnauralCore/ui/components/GnauralScheduleView.vue']

describe('модификатор клиента', () => {
  test('Ctrl и Cmd равны, без них — нет', () => {
    expect(holdsModifier({ ctrlKey: true, metaKey: false })).toBe(true)
    expect(holdsModifier({ ctrlKey: false, metaKey: true })).toBe(true)
    expect(holdsModifier({ ctrlKey: false, metaKey: false })).toBe(false)
  })

  test('подпись на маке — ⌘, на остальных прежняя', () => {
    expect(modifierText('Ctrl+Shift+Z / Ctrl+Y', true)).toBe('⌘Shift+Z / ⌘Y')
    expect(modifierText('отпустить Ctrl — один шаг', true)).toBe('отпустить ⌘ — один шаг')
    expect(modifierText('Control, Ctrlx', true)).toBe('Control, Ctrlx')
    expect(modifierText('Ctrl+Shift+Z', false)).toBe('Ctrl+Shift+Z')
  })

  test('сообщения приложения приходят уже с подписью клиента, остальное не тронуто', () => {
    const host = { ru: { a: { b: 'Фильтр (Ctrl+S)', c: 'без сочетания' } } }
    const read = (aMac: boolean) => (assembleAppMessages(host, [], aMac).ru as unknown as { a: Record<string, string> }).a
    expect(read(true)).toEqual({ b: 'Фильтр (⌘S)', c: 'без сочетания' })
    expect(read(false)).toEqual(host.ru.a)
  })

  test('ни один жест не смотрит на ctrlKey сам — кроме колеса', () => {
    const offenders = ['GnauralCore', 'HostKitCore'].flatMap((aRepo) => {
      const files = [...new Bun.Glob('ui/**/*.{ts,vue}').scanSync({ cwd: join(WORKSPACE, aRepo) })]
        .map((aFile) => aFile.replaceAll('\\', '/'))
        .filter((aFile) => !aFile.includes('/node_modules/') && !aFile.endsWith('.test.ts'))
      expect(files.length).toBeGreaterThan(10)
      return files.flatMap((aFile) => {
        const count = readFileSync(join(WORKSPACE, aRepo, aFile), 'utf8').match(/\.(?:ctrlKey|metaKey)\b/gu)?.length ?? 0
        const name = `${aRepo}/${aFile}`
        const allowed = name === 'HostKitCore/ui/app/client-modifier.ts' ? 2 : WHEEL_SITES.includes(name) ? 1 : 0
        return count === allowed ? [] : [`${name}: ${count}`]
      })
    })
    expect(offenders).toEqual([])
  })
})
