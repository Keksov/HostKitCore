// GCY1.7 (план gnauralcity, GCY-D4, GCY-D29): HTTP-утилиты ответа каркаса сервера. Три функции
// переехали из `MindWaveCore/server/server.ts` (были `:222`, `:232`, `:278`) телами побайтно;
// добавлен только `export`. Хост импортирует их под ТЕМИ ЖЕ именами: замки, читающие текст
// `server.ts` (`errorResponse(400, …)` и т. п.), видят прежние литералы.
//
// Контракт ошибок — клиентский: `requestJson` (`HostKitCore/ui/shell/admin-api.ts` и клиенты модулей)
// читает `payload.error`. Текст «Invalid JSON body» видит клиент — менять его нельзя; серверный код узнаёт
// этот отказ по классу (`isInvalidJsonBodyError`, GAF2.2), а не по тексту.

export const jsonResponse = (aData: unknown, aStatus = 200): Response => {
  return new Response(JSON.stringify(aData), {
    status: aStatus,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store"
    }
  })
}

export const errorResponse = (aStatus: number, aMessage: string): Response => {
  return jsonResponse({ error: aMessage }, aStatus)
}

// GCY3.6 (GCY-D4: утилиты разбора запроса — каркаса): булев параметр строки запроса. Перенесён из
// `MindWaveCore/server/server.ts` (был `:248-262` редакции 45b7899) побайтно, добавлен только `export`.
// Его зовут ручка логов хоста (`favorite`) и ручка `/api/audio/file` модуля GnauralCore (`singleLoop`) —
// одна копия на обоих. Текст отказа (с «favorite» и для `singleLoop` тоже) — прежний: у `audio/file`
// вызов стоит вне try, и исключение уходит в Bun как 500 (поведение не менялось).
export const parseBooleanQuery = (aValue: string | null): boolean | undefined => {
  if (aValue === null || aValue === "") {
    return undefined
  }

  if (aValue === "1" || aValue.toLowerCase() === "true") {
    return true
  }

  if (aValue === "0" || aValue.toLowerCase() === "false") {
    return false
  }

  throw new Error("favorite must be true/false or 1/0")
}

/** Тело запроса — не JSON. Текст — договор с клиентом (см. шапку). */
export class InvalidJsonBodyError extends Error {
  constructor(aCause: Error | undefined) {
    super("Invalid JSON body", { cause: aCause })
  }
}

export const isInvalidJsonBodyError = (aError: unknown): aError is InvalidJsonBodyError => aError instanceof InvalidJsonBodyError

export const parseJsonBody = async (aRequest: Request): Promise<unknown> => {
  try {
    return await aRequest.json()
  } catch (error) {
    throw new InvalidJsonBodyError(error instanceof Error ? error : undefined)
  }
}
