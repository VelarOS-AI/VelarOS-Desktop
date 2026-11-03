import {
  isEmpty,
  isPlainObject,
  isPresent,
  isString,
  mapDefined,
  optionalWhen,
} from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'

import type { HttpErrorDetail, JsonRequestOptions } from '../infrastructure/HttpClient'

/** 校验官网 origin；调用者提供所属错误语义。 */
export function normalizeWebsiteOrigin(
  value: string,
  code: 'SECURITY' | 'INVARIANT',
  malformedMessage: string,
  unsafeMessage: string
): string {
  let url: URL
  try {
    url = new URL(value)
  } catch (error) {
    throw new AppError(code, malformedMessage, error)
  }
  const loopback = ['localhost', '127.0.0.1', '[::1]', '::1'].includes(url.hostname)
  if (
    (url.protocol !== 'https:' && !(loopback && url.protocol === 'http:')) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    (url.pathname !== '/' && !isEmpty(url.pathname))
  ) {
    throw new AppError(code, unsafeMessage)
  }
  return url.origin
}

/** 调用者可以覆盖默认请求头，键名按 HTTP 的大小写无关规则合并。 */
export function buildJsonRequest(options: JsonRequestOptions): RequestInit {
  const headers = new Headers({ Accept: 'application/json' })
  const body = mapDefined(options.body, JSON.stringify)
  if (isPresent(body)) headers.set('Content-Type', 'application/json')
  for (const [name, value] of Object.entries(options.headers ?? {})) headers.set(name, value)
  return { method: options.method ?? 'GET', headers, body, signal: options.signal }
}

/** 给用户可见请求错误加上业务上下文。 */
export function httpErrorPrefix(context?: string): string {
  return context ? `${context} ` : ''
}

/** 提取 Cloud 错误信封；其他响应以有界文本作为诊断详情。 */
export function parseHttpErrorDetail(source: string): HttpErrorDetail {
  const text = source.trim()
  if (text) {
    try {
      const parsed: unknown = JSON.parse(text)
      if (isPlainObject(parsed) && isPlainObject(parsed.error) && isString(parsed.error.message))
        return {
          message: parsed.error.message.slice(0, 200),
          details: optionalWhen(isPlainObject, parsed.error.details),
        }
    } catch (error) {
      // HTTP 错误正文允许是纯文本；只将 JSON 语法错误归入这一正常分支。
      if (!(error instanceof SyntaxError)) throw error
    }
  }
  return { message: text.slice(0, 200) }
}
