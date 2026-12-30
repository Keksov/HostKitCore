// linux-macos LMX6.7 (LMX-D16, QA-I146): модификатор клиента — одна функция на все жесты и подписи.
import { describe, expect, test } from 'bun:test'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

import { assembleAppMessages } from './app-messages'
import { holdsModifier, modifierText } from './client-modifier'

const WORKSPACE = resolve(import.meta.dir, '..', '..', '..')
/** Пометка строки, которая читает ctrlKey сама. У колеса его ставит и щипок трекпада, второго модификатора там нет. */
const WHEEL_MARK = '// колесо: ctrlKey'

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
    const uiDirs = readdirSync(WORKSPACE).map((aRepo) => join(WORKSPACE, aRepo, 'ui')).filter((aDir) => existsSync(aDir))
    expect(uiDirs.length).toBeGreaterThan(1)
    const offenders = uiDirs.flatMap((aDir) => [...new Bun.Glob('**/*.{ts,vue}').scanSync({ cwd: aDir })]
      .filter((aFile) => !/node_modules|\.test\.ts$|client-modifier\.ts$/u.test(aFile))
      .flatMap((aFile) => readFileSync(join(aDir, aFile), 'utf8').split('\n')
        .filter((aLine) => /\.(?:ctrlKey|metaKey)\b/u.test(aLine) && !aLine.includes(WHEEL_MARK))
        .map((aLine) => `${join(aDir, aFile)}: ${aLine.trim()}`)))
    expect(offenders).toEqual([])
  })
})
