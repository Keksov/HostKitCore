// GCY1.7 (план gnauralcity, GCY-D29): фабрика старта сервера хоста. Хост (точка входа — у MindWave
// `MindWaveCore/server/server.ts`) готовит свои сессии и сторы и зовёт `startHostServer` с
// конфигурацией: порт, idleTimeout, каталог статики, админ-ручки (каталог UI, перезапуск, свои
// действия) и СПИСОК МОДУЛЕЙ. Каркас не знает ни продукта, ни модулей (GCY-D19): модуль — это три
// необязательные части, HTTP, ws и `dispose`.
//
// Что делает каркас — ровно то, что делал `Bun.serve` в `server.ts` до GCY1.7 (было `:2894-2999`):
//   * `Bun.serve` на `127.0.0.1` (AR1.1, AR-D1: только loopback — весь доступ к файлам машины безопасен
//     лишь за ним), порт и idleTimeout — от хоста (у MindWave idleTimeout 0 — починка F-0026, замок T-42);
//   * `fetch`: (с OG1.1, F-0105) охранник Host/Origin — чужая страница или чужое имя хоста → 403 →
//     upgrade `/ws/ui` (данные сокета `{ kind: "ui", clientIp }`) → админ-ручки
//     `/api/admin/bun-actions*` → HTTP-обработчики модулей ПО ПОРЯДКУ списка (первый не-`null` ответ
//     выигрывает) → хвост `/api/*`: JSON 404 «API route not found» (с GCY3.6) → статика. Админ-ручки
//     раньше модулей: до GCY3.6 общий хвост «нет такой /api-ручки — 404» стоял у хоста (у MindWave —
//     `handleApiRequest`), и он съел бы их. До GCY1.7 они стояли внутри `handleApiRequest`; пути у них
//     свои, ни одна другая ручка их не принимает, так что порядок для запроса не изменился. Хвост 404
//     с GCY3.6 — каркаса: модуль, отвечающий 404 на чужой `/api`, съел бы ручки модулей после него;
//   * ws: `open` — подписка на тему `"ui"` (её публикуют модули: `server.publish("ui", …)`), затем
//     `open` модулей по порядку; `message` — текст (Buffer → utf8); эхо живости оболочки (`ui_echo`
//     с непустым `requestId`) каркас отвечает сам, тому же сокету, и модулям не отдаёт (GCY2.2,
//     GCY-D23 — `./ui-echo.ts`); всё прочее — по ЗАЯВКАМ (GCY3.7, GCY-D25): разобранный JSON
//     предлагается `ws.claims` модулей по порядку списка, и ПЕРВЫЙ заявивший получает сообщение один;
//     незаявленное (и битый JSON — его не заявляет никто) — `message` каждого модуля БЕЗ заявки
//     (у MindWave это его диспетчер: `invalid-json`, `invalid-message`, свои типы); ждём всех;
//     `close` — модулям по порядку;
//   * цепочка останова (`shutdown.ts`): SIGINT/SIGTERM/beforeExit — сразу после `Bun.serve`, как было;
//   * (LRL2.2, LRL-D9) процесс сервера — класс «выше обычного» до `Bun.serve` (`./process-priority.ts`; дети его не
//     наследуют — рендеры и движки остаются обычными; отказ ОС сервер не роняет);
//   * (LRL2.2, LRL-D11) ловушка стоянки цикла событий (`./loop-stall-trap.ts`): встал больше чем на секунду — строка в
//     `loop-stall.log` каталога диагностики хоста;
//   * (LAD2.1, LAD-D8) сторож простоя (`./cpu-idle-watch.ts`): секунда без свободного процессора — сообщение `ui_cpu_busy`
//     на тему `"ui"`; транспорт страницы принимает его сам, модулям оно не показывается.
// Возвращает тот же объект `Bun.Server`, что отдал `Bun.serve`, — хосту он нужен для `publish`.

import type { Server, ServerWebSocket, WebSocketHandler } from "bun"

import { createAdminBunActions, type AdminBunActions, type AdminBunActionsConfig } from "./admin"
import { startCpuIdleWatch } from "./cpu-idle-watch"
import { errorResponse } from "./http"
import { foreignRequestRefusal } from "./loopback"
import { startLoopStallTrap } from "./loop-stall-trap"
import { raiseServerPriority } from "./process-priority"
import { createShutdownChain, registerShutdownHandlers, type ModuleDisposer, type ShutdownChain } from "./shutdown"
import { createStaticHandler } from "./static"
import { uiEchoAckFor } from "./ui-echo"

/** Путь ws-канала оболочки (клиент — `HostKitCore/ui/ws/ws.ts`). */
export const UI_WS_PATH = "/ws/ui"
/** Тема, на которую подписан каждый ws-клиент оболочки; модули публикуют в неё свои события. */
export const UI_WS_TOPIC = "ui"

/** Данные ws-сокета: адрес клиента запоминается при upgrade — модули сужают по нему доступ (loopback). */
export interface HostSocketData {
  readonly kind: "ui"
  readonly clientIp: string | null
}

export type HostServerInstance = Server<HostSocketData>
export type HostSocket = ServerWebSocket<HostSocketData>

export interface HostServerModuleWs {
  /**
   * Заявка на сообщение (GCY3.7, GCY-D25): `true` — «это моё». Получает разобранный JSON (битый JSON
   * не предлагается никому). Заявка обязана ПРОВЕРЯТЬ форму, а не только тип: незаявленное уходит
   * модулям без заявки, и их ответ на негодное («неизвестный тип») не должен пропасть. Модуль без
   * `claims` — приёмник всего незаявленного (прежняя раздача).
   */
  claims?(aMessage: unknown): boolean
  open?(aSocket: HostSocket): void
  message?(aSocket: HostSocket, aText: string): void | Promise<void>
  close?(aSocket: HostSocket): void
}

export interface HostServerModule {
  /** Имя для диагностики. */
  readonly name: string
  /** HTTP: ответ, или `null` — «не моё», запрос идёт следующему модулю, затем статике. */
  readonly fetch?: (aRequest: Request, aServer: HostServerInstance) => Response | null | Promise<Response | null>
  readonly ws?: HostServerModuleWs
  /** Уборка при останове (цепочка `shutdown.ts`, по порядку списка модулей). */
  readonly dispose?: ModuleDisposer
}

export interface HostServerConfig {
  readonly port: number
  /** Секунды; 0 — таймаут отключён. */
  readonly idleTimeout: number
  /** Каталог собранного UI (абсолютный). */
  readonly publicDir: string
  /** Каталог диагностики хоста (абсолютный; его `server/var`): туда пишет ловушка стоянки цикла событий (LRL-D11). */
  readonly diagnosticsDir: string
  readonly admin: AdminBunActionsConfig
  readonly modules: readonly HostServerModule[]
}

export interface HostServer {
  readonly server: HostServerInstance
  readonly shutdown: ShutdownChain
}

export interface HostFetchParts {
  readonly admin: Pick<AdminBunActions, "handleRequest">
  readonly modules: readonly HostServerModule[]
  readonly serveStatic: (aPathname: string) => Promise<Response>
  /** Строка в вывод сервера на отказ охранника (OG1.1); по умолчанию `console.warn`. */
  readonly log?: (aLine: string) => void
}

/** `fetch` сервера хоста; отдельно от `Bun.serve`, чтобы его порядок проверялся без сокетов. */
export const createHostFetch = (aParts: HostFetchParts) => {
  const log = aParts.log ?? ((aLine: string) => console.warn(aLine))
  return async (aRequest: Request, aServer: HostServerInstance): Promise<Response | undefined> => {
    const url = new URL(aRequest.url)

    // OG1.1 (план origin-guard, OG-D3, F-0105): охранник Host/Origin — ПЕРВЫМ, до upgrade `/ws/ui`,
    // админ-ручек, модулей и статики: чужая страница не получает ни сокета, ни ответа, ни побочного
    // действия «простого» POST. Каждый отказ — одна строка в выводе, чтобы «не подключается» было
    // видно (правило и его причины — `foreignRequestRefusal`, ./loopback.ts).
    const refusal = foreignRequestRefusal(aRequest)
    if (refusal !== null) {
      log(`[origin-guard] refused ${aRequest.method} ${url.pathname}: ${refusal.header} ${JSON.stringify(refusal.value)} is not loopback`)
      return errorResponse(403, refusal.message)
    }

    if (url.pathname === UI_WS_PATH) {
      const ok = aServer.upgrade(aRequest, {
        // AC3.2 (audio-panel-cleanup): remember the client's address so the spectrogram-open handler
        // (which reads whole-machine files via the fs-browser roots) can restrict itself to loopback.
        data: { kind: "ui", clientIp: aServer.requestIP(aRequest)?.address ?? null }
      })
      return ok ? undefined : new Response("WebSocket upgrade failed", { status: 400 })
    }

    const adminResponse = await aParts.admin.handleRequest(aRequest)
    if (adminResponse !== null) {
      return adminResponse
    }

    for (const hostModule of aParts.modules) {
      if (hostModule.fetch === undefined) {
        continue
      }

      const moduleResponse = await hostModule.fetch(aRequest, aServer)
      if (moduleResponse !== null) {
        return moduleResponse
      }
    }

    // GCY3.6 (GCY-D25, решение T1): ни один модуль не взял `/api/*` — JSON 404 «API route not found».
    // Этот хвост стоял последней строкой `handleApiRequest` MindWave (`server.ts`, редакция 45b7899) и
    // переехал сюда, когда ручки разошлись по двум модулям (хост и аудио-компонент): у модуля хвоста
    // быть не может — он съел бы ручки модулей, стоящих после него. Признак «это /api» — тот же, что
    // был у хоста: первый непустой сегмент пути. Клиент GnauralCore узнаёт по этому ответу «сервер
    // прошлой сборки» (`GnauralCore/ui/project-api.ts`), поэтому текст и форма — прежние, байт в байт.
    if (url.pathname.split("/").filter(Boolean)[0] === "api") {
      return errorResponse(404, "API route not found")
    }

    return aParts.serveStatic(url.pathname)
  }
}

/** Нет годного JSON — заявки не спрашиваются (отдельный знак: любой разобранный JSON — значение). */
const NOT_JSON: unique symbol = Symbol("not-json")

const parseForClaims = (aText: string): unknown => {
  try {
    return JSON.parse(aText) as unknown
  } catch {
    return NOT_JSON
  }
}

/**
 * ws-обработчик каркаса: `open`, `message` и `close` у него есть ВСЕГДА. Тип говорит это сам, потому что
 * `WebSocketHandler` из bun-types 1.4 объявляет `message` необязательным, и без этого вызов
 * `handler.message(...)` в тестах каркаса и хоста не проходил бы typecheck.
 */
export type HostWebSocketHandler = WebSocketHandler<HostSocketData> &
  Required<Pick<WebSocketHandler<HostSocketData>, "open" | "message" | "close">>

/** ws-обработчик сервера хоста: подписка на тему оболочки и раздача модулям по заявкам. */
export const createHostWebSocket = (aModules: readonly HostServerModule[]): HostWebSocketHandler => {
  return {
    open(aSocket) {
      aSocket.subscribe(UI_WS_TOPIC)
      for (const hostModule of aModules) {
        hostModule.ws?.open?.(aSocket)
      }
    },
    async message(aSocket, aMessage) {
      const text = typeof aMessage === "string" ? aMessage : Buffer.from(aMessage).toString("utf8")
      // GCY2.2 (GCY-D23): эхо живости оболочки отвечает каркас — тому же сокету, модулям не отдаёт
      // (правило и форма ответа — `./ui-echo.ts`).
      const echoAck = uiEchoAckFor(text)
      if (echoAck !== null) {
        aSocket.send(echoAck)
        return
      }
      // GCY3.7 (GCY-D25): заявки. Между приходом сообщения и вызовом модуля нет ни одного `await` —
      // синхронный префикс обработчика модуля (снимок поколения `beginStart`, F-0042 путь 5) остаётся
      // в том же тике, что и раньше.
      const parsed = parseForClaims(text)
      if (parsed !== NOT_JSON) {
        for (const hostModule of aModules) {
          const ws = hostModule.ws
          if (ws?.claims !== undefined && ws.claims(parsed) === true) {
            await ws.message?.(aSocket, text)
            return
          }
        }
      }
      await Promise.all(
        aModules
          .filter((aModule) => aModule.ws?.claims === undefined)
          .map((aModule) => aModule.ws?.message?.(aSocket, text)),
      )
    },
    close(aSocket) {
      for (const hostModule of aModules) {
        hostModule.ws?.close?.(aSocket)
      }
    }
  }
}

export const startHostServer = (aConfig: HostServerConfig): HostServer => {
  raiseServerPriority()
  const shutdown = createShutdownChain(
    aConfig.modules.flatMap((aModule) => (aModule.dispose === undefined ? [] : [aModule.dispose])),
  )
  const admin = createAdminBunActions(aConfig.admin, { exitAfterDispose: shutdown.exitAfterDispose })

  const server = Bun.serve<HostSocketData>({
    port: aConfig.port,
    // access-preset-root AR1.1 (AR-D1): bind loopback-only. The whole-machine file access a host
    // grants is safe behind 127.0.0.1 — no LAN client can reach it. Per-endpoint loopback gates of the
    // modules (`isLoopbackAddress`, ./loopback.ts) stay as defense in depth.
    hostname: "127.0.0.1",
    idleTimeout: aConfig.idleTimeout,
    fetch: createHostFetch({ admin, modules: aConfig.modules, serveStatic: createStaticHandler(aConfig.publicDir) }),
    websocket: createHostWebSocket(aConfig.modules),
  })

  registerShutdownHandlers(shutdown)
  startLoopStallTrap(aConfig.diagnosticsDir)
  startCpuIdleWatch((aEvent) => server.publish(UI_WS_TOPIC, JSON.stringify(aEvent)))

  return { server, shutdown }
}
