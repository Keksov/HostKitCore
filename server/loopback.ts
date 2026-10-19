// GCY1.7 (план gnauralcity, GCY-D4, GCY-D29): общие сетевые охранники каркаса сервера. Первые две
// функции переехали из `MindWaveCore/server/fs-browser-server.ts` (были `:37` и `:54`) вместе со своими
// комментариями, телами побайтно; `fs-browser-server.ts` реэкспортирует их, чтобы его потребители и
// тест не менялись. OG1.1 (план origin-guard, OG-D3): сюда же переехал `isLoopbackOrigin` (NP7.16, был
// в `GnauralCore/server/fs-browser-server.ts`, тело побайтно, реэкспортируется оттуда же) — теперь он
// судит не только запись файлового браузера, но и КАЖДЫЙ запрос к серверу хоста
// (`foreignRequestRefusal` в конце файла).

// Bun's fetch honors HTTP_PROXY/NO_PROXY. On machines with a local proxy tool (e.g.
// HTTP_PROXY=http://127.0.0.1:2080) same-machine loopback requests would be routed through the
// proxy and fail (ECONNRESET/502) — breaking the loopback file-browse server (FB-D2) and its tests.
// Ensure the loopback hosts are always in NO_PROXY so loopback is reachable, while leaving the proxy
// intact for genuine external hosts (bun install, etc.). Bun does NOT override env vars already set
// in the environment from a .env file, so this must mutate process.env in-process, early at startup.
// F-0012 (ИЗМЕРЕНО 2026-08-08, Bun 1.3.11): эта функция НЕ чинит fetch внутри УЖЕ ЗАПУЩЕННОГО
// процесса. Bun читает прокси-настройки один раз на старте, поэтому после мутации process.env
// собственный fetch по-прежнему уходит в прокси и получает 502; проверено втроём: как есть — 502,
// с `proxy: ""` в опциях запроса — 502, и только NO_PROXY, выставленный ДО старта процесса, — 200.
// Отсюда `"test": "NO_PROXY=… bun test"` в package.json: четыре теста fs-browser падали именно на
// этом, а не на своём предмете. Функция оставлена: она приводит окружение в порядок для ДОЧЕРНИХ
// процессов (их Bun/node стартуют уже с исправленным NO_PROXY) и безвредна.
export const ensureLoopbackNoProxy = (): void => {
  const loopbackHosts = ["localhost", "127.0.0.1", "::1"]
  for (const key of ["NO_PROXY", "no_proxy"] as const) {
    const existing = (process.env[key] ?? "")
      .split(",")
      .map((token) => token.trim())
      .filter((token) => token !== "")
    const merged = new Set(existing)
    for (const host of loopbackHosts) {
      merged.add(host)
    }
    process.env[key] = [...merged].join(",")
  }
}

// Loopback detection for /api/fs/info on the main (LAN-facing) server. Covers IPv4, IPv6, and the
// IPv4-mapped-IPv6 form Bun may report.
export const isLoopbackAddress = (aAddress: string | null | undefined): boolean => {
  if (aAddress === null || aAddress === undefined || aAddress === "") {
    return false
  }
  return (
    aAddress === "127.0.0.1" ||
    aAddress.startsWith("127.") ||
    aAddress === "::1" ||
    aAddress === "::ffff:127.0.0.1" ||
    aAddress.startsWith("::ffff:127.")
  )
}

/**
 * NP7.16: is this `Origin` header a page served from THIS machine? Hosts only — any port: the UI is
 * served by the main server (prod), by quasar dev on :9000, or by a uitest sandbox on its own port.
 * `null` (file://, sandboxed frames) and anything unparsable are not loopback.
 */
export const isLoopbackOrigin = (aOrigin: string): boolean => {
  let hostname: string
  try {
    hostname = new URL(aOrigin).hostname
  } catch {
    return false
  }
  // NOT isLoopbackAddress(): that one judges socket addresses and accepts any «127.» prefix, while a
  // page's host is a NAME — «127.0.0.1.example.com» starts the same way and is somebody's website.
  return hostname === "localhost" || hostname === "[::1]" || /^127(\.\d{1,3}){3}$/.test(hostname)
}

// OG1.1 (OG-D3): заголовок `Host` — то же правило имени, что у `isLoopbackOrigin`, с необязательным
// портом. Сверяется строкой целиком, а не разбором URL: `new URL("http://evil@127.0.0.1")` отдал бы
// hostname 127.0.0.1, а `Host` с userinfo — не loopback-имя, а мусор.
const LOOPBACK_HOST_HEADER = /^(localhost|\[::1\]|127(\.\d{1,3}){3})(:\d{1,5})?$/i

/** Чем запрос оказался чужим: заголовок и его значение (для строки в выводе) и текст отказа клиенту. */
export interface ForeignRequestRefusal {
  readonly header: "host" | "origin"
  readonly value: string
  readonly message: string
}

/**
 * OG1.1 (план origin-guard, OG-D2/OG-D3, F-0105): чужой ли запрос серверу на 127.0.0.1. Привязка к
 * loopback (AR-D1) не пускает сеть, но не браузер этой же машины: страница ЛЮБОГО сайта может открыть
 * ws на 127.0.0.1 и прислать «простой» POST без preflight, а DNS-подмена имени делает её запросы
 * вовсе «своими» для браузера. Поэтому:
 *   * `Host` не loopback-имя (`localhost`, `[::1]`, `127.x.x.x`, любой порт) → чужой (DNS-подмена);
 *   * `Origin` есть и не loopback-страница (`isLoopbackOrigin`; `null` и неразбираемый — чужие) → чужой;
 *   * `Origin` нет → свой: так ходят не-браузерные клиенты (node/Bun в тестах и пробах) и навигация
 *     браузера; браузер шлёт Origin всегда при upgrade WebSocket и при любом кросс-доменном запросе,
 *     включая `no-cors` POST.
 * `null` — запрос свой. Без `Host` (так бывает только у `Request`, собранного в коде) судим имя из URL.
 */
export const foreignRequestRefusal = (aRequest: Request): ForeignRequestRefusal | null => {
  const host = aRequest.headers.get("host") ?? new URL(aRequest.url).host
  if (!LOOPBACK_HOST_HEADER.test(host)) {
    return { header: "host", value: host, message: "Request to a foreign host name refused" }
  }
  const origin = aRequest.headers.get("origin")
  if (origin !== null && !isLoopbackOrigin(origin)) {
    return { header: "origin", value: origin, message: "Request from a foreign page refused" }
  }
  return null
}
