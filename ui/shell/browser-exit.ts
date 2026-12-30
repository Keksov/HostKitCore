// linux-macos LMX6.9 (LMX-D3): «Выход» там, где у страницы нет своего окна программы, — в обычном браузере.
//
// Окно AppCore закрывается само (`window.__appcoreExit`), вкладку же скрипт закрыть не может: её открыл не он. Поэтому
// «Выход» просит сервер остановиться и закрывает страницу экраном (`ShellExitScreen.vue`): работа сохранена, вкладку можно
// закрыть. Сервер вправе отказаться — его запустили не `bun run app`, и он нужен кому-то ещё; тогда экран про него молчит.
import { ref } from 'vue'

import { adminApi } from './admin-api'

/** null — программа работает; иначе остановлен ли сервер. */
export const browserExit = ref<{ readonly serverStopped: boolean } | null>(null)

interface HostWindow {
  readonly __appcoreExit?: () => void
}

/** Закрыть окно программы, если оно есть; false — страница в обычном браузере. */
export function closeHostWindow(): boolean {
  const { __appcoreExit: exit } = window as unknown as HostWindow
  if (typeof exit !== 'function') return false
  exit()
  return true
}

export const hasHostWindow = (): boolean => typeof (window as unknown as HostWindow).__appcoreExit === 'function'

/** Звать, когда всё уже записано: после остановки сервера писать некуда. */
export async function exitInBrowser(): Promise<void> {
  let serverStopped = false
  try {
    await adminApi.stopServer()
    serverStopped = true
  } catch (error) {
    console.info('[exit] сервер продолжает работать:', error instanceof Error ? error.message : error)
  }
  browserExit.value = { serverStopped }
  window.close() // закроет только окно, открытое скриптом
}
