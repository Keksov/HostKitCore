// linux-macos LMX6.7 (LMX-D16): модификатор сочетаний и жестов — Ctrl, на маке ещё и Cmd. Клавиатура стоит у клиента, поэтому
// система берётся из браузера, а не у сервера: страница с Linux-сервера, открытая на маке, говорит «⌘».
//
// Cmd принимается везде, где принимается Ctrl, на любой системе: так сочетания работали и раньше. От системы зависят только
// подписи. Ctrl+колесо здесь ни при чём: щипок трекпада приходит колесом с ctrlKey, и второго модификатора ему не нужно.

export interface ModifierState {
  readonly ctrlKey: boolean
  readonly metaKey: boolean
}

export const holdsModifier = (aEvent: ModifierState): boolean => aEvent.ctrlKey || aEvent.metaKey

/** Берётся в момент вызова: в тестах браузера нет. */
export const isMacClient = (): boolean => typeof navigator !== 'undefined' && /^(?:Mac|iP)/u.test(navigator.platform ?? '')

/** Подпись с «Ctrl» — такой, какой её ждёт клавиатура клиента: «Ctrl+Shift+Z» на маке — «⌘Shift+Z». */
export const modifierText = (aText: string, aMac: boolean = isMacClient()): string =>
  aMac ? aText.replace(/\bCtrl\b\+?/gu, '⌘') : aText
