import { isPresent, isString, stringifyPretty } from '@velaros-ai/core'
const MAX_BODY_CHARS = 64 * 1024

export function headersToRecord(headers: Headers): Record<string, string> {
  const record: Record<string, string> = {}
  headers.forEach((value, key) => {
    record[key] = value
  })
  return record
}

export function parseUrlParts(url: string): {
  pathname: string
  searchParams: Record<string, string>
} {
  try {
    const parsed = new URL(url, window.location.origin)
    const searchParams: Record<string, string> = {}
    parsed.searchParams.forEach((value, key) => {
      searchParams[key] = value
    })
    return {
      pathname: `${parsed.pathname}${parsed.hash}`,
      searchParams,
    }
  } catch {
    // arch-guard:silent-catch-ok URL 解析失败退回原文与空参数，调试展示兜底
    return { pathname: url, searchParams: {} }
  }
}

export async function readTextBodyPreview(
  source: LooseOptional<Response | Request>
): Promise<{
  text: Nullable<string>
  truncated: boolean
  sizeBytes: Nullable<number>
  contentType: Nullable<string>
}> {
  if (!source) return { text: null, truncated: false, sizeBytes: null, contentType: null }

  const contentType = source.headers.get('content-type')

  try {
    const cloned = source.clone()
    const rawText = await cloned.text()
    const sizeBytes = new TextEncoder().encode(rawText).length
    let text = rawText
    let truncated = false

    if (rawText.length > MAX_BODY_CHARS) {
      text = `${rawText.slice(0, MAX_BODY_CHARS)}\n… [truncated ${rawText.length - MAX_BODY_CHARS} chars]`
      truncated = true
    }

    if (contentType?.includes('json') && !truncated) {
      try {
        text = stringifyPretty(JSON.parse(rawText))
      } catch {
        // arch-guard:silent-catch-ok JSON 解析失败时保留原始文本展示。
      }
    }

    return { text, truncated, sizeBytes, contentType }
  } catch {
    return {
      text: '[unable to read body]',
      truncated: false,
      sizeBytes: null,
      contentType,
    }
  }
}

export async function readInitBodyPreview(
  body: LooseOptional<BodyInit>
): Promise<{ text: Nullable<string>; truncated: boolean }> {
  if (!isPresent(body)) return { text: null, truncated: false }

  if (isString(body)) {
    if (body.length <= MAX_BODY_CHARS) return { text: body, truncated: false }
    return {
      text: `${body.slice(0, MAX_BODY_CHARS)}\n… [truncated ${body.length - MAX_BODY_CHARS} chars]`,
      truncated: true,
    }
  }

  if (body instanceof URLSearchParams) {
    const text = body.toString()
    return { text, truncated: false }
  }

  if (body instanceof Blob) {
    const previewBlob = body.size > MAX_BODY_CHARS ? body.slice(0, MAX_BODY_CHARS) : body
    const text = await previewBlob.text()
    if (body.size <= MAX_BODY_CHARS) return { text, truncated: false }
    return {
      text: `${text}\n… [truncated ${body.size - MAX_BODY_CHARS} bytes]`,
      truncated: true,
    }
  }

  const bodyKind = body instanceof FormData ? 'FormData' : body?.constructor?.name
  return { text: bodyKind ? `[${bodyKind}]` : '[body]', truncated: false }
}

export function mergeHeaderRecords(
  ...records: Array<Record<string, string> | undefined>
): Record<string, string> {
  return Object.assign({}, ...records.filter((record) => !!record))
}
