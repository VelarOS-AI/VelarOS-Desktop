import { Log } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'
import type { FetchTransport } from '@velaros-ai/velaros/core/utils/fetchWithTimeout'
import { fetchWithTimeout } from '@velaros-ai/velaros/core/utils/fetchWithTimeout'

import { buildJsonRequest, httpErrorPrefix, parseHttpErrorDetail } from '../utils/network'

export interface JsonRequestOptions {
  readonly url: string
  readonly method?: 'DELETE' | 'GET' | 'PATCH' | 'POST' | 'PUT'
  readonly headers?: Record<string, string>
  readonly body?: unknown
  readonly timeoutMs?: number
  readonly signal?: AbortSignal
  readonly errorContext?: string
}

export interface HttpErrorDetail {
  readonly message: string
  readonly details?: Record<string, unknown>
}

export interface HttpClientApi {
  requestJson<T>(options: JsonRequestOptions): Promise<T>
  postJson<T>(url: string, options?: Omit<JsonRequestOptions, 'method' | 'url'>): Promise<T>
}

/** 组合 Fetch 与 Desktop 的 Cloud 错误语义；每次调用独立持有请求生命周期。 */
export function createHttpClient(fetcher: FetchTransport = fetch): HttpClientApi {
  async function requestJson<T>(options: JsonRequestOptions): Promise<T> {
    const prefix = httpErrorPrefix(options.errorContext)
    try {
      return await fetchWithTimeout(
        options.url,
        buildJsonRequest(options),
        async (response) => {
          if (response.ok) return (await response.json()) as T
          const detail = await readErrorDetail(response)
          if (response.status === 401) {
            switch (detail.details?.reason) {
              case 'desktop_session_replaced':
                throw new AppError('SESSION_REPLACED', detail.message, undefined, detail.details)
              case 'desktop_device_revoked':
                throw new AppError('DEVICE_REVOKED', detail.message, undefined, detail.details)
              default:
                throw new AppError('AUTH', `${prefix}登录状态已失效，请重新登录。`)
            }
          }
          throw new AppError(
            'NETWORK',
            `${prefix}请求失败：${response.status} ${response.statusText}${detail.message ? ` - ${detail.message}` : ''}`
          )
        },
        { timeoutMs: options.timeoutMs ?? 30_000, fetch: fetcher }
      )
    } catch (error) {
      options.signal?.throwIfAborted()
      if (error instanceof AppError) throw error
      if (error instanceof Error && (error.name === 'AbortError' || error.name === 'TimeoutError'))
        throw new AppError('TIMEOUT', `${prefix}请求超时`, error)
      throw AppError.from(error, 'NETWORK')
    }
  }

  return {
    requestJson,
    postJson: (url, options = {}) => requestJson({ ...options, method: 'POST', url }),
  }
}

/** 正文读取失败仍保留 HTTP 状态；取消必须向上传递，才能由请求边界收束。 */
async function readErrorDetail(response: Response): Promise<HttpErrorDetail> {
  try {
    return parseHttpErrorDetail(await response.text())
  } catch (error) {
    if (error instanceof Error && (error.name === 'AbortError' || error.name === 'TimeoutError'))
      throw error
    Log.tag('HttpClient').debug('读取 HTTP 错误响应正文失败，使用空详情', { error: String(error) })
    return { message: '' }
  }
}
