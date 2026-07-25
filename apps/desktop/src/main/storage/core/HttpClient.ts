import { isObject, isPresent, isString, Log, mapDefined, optionalWhen,optionalWhenLazy } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import { TimerScope } from '@velaros-ai/core/utils/TimerScope'

import { Singleton } from './Singleton'

const DEFAULT_TIMEOUT_MS = 30_000
const log = Log.tag('HttpClient')

type HeaderEntry = [string, string]

interface HttpErrorDetail {
  readonly code?: string
  readonly message: string
  readonly details?: Record<string, unknown>
}

/** JSON 请求参数。 */
interface JsonRequestOptions {
  url: string
  method?: 'DELETE' | 'GET' | 'PATCH' | 'POST' | 'PUT'
  headers?: Record<string, string>
  body?: any
  timeoutMs?: number
  errorContext?: string
}

function optionalHeader(name: string, value: LooseOptional<string>): HeaderEntry[] {
  return isPresent(value) ? [[name, value]] : []
}

/**
 * 简单 JSON HTTP 客户端。
 *
 * 统一处理 JSON body/header、超时、非 2xx 错误文本读取和 AppError 转换。
 */
class HttpClient extends Singleton {
  constructor() {
    super()
  }

  /** 发送 JSON 请求并解析 JSON 响应。 */
  public async requestJson<TResponse>(options: JsonRequestOptions): Promise<TResponse> {
    const timers = new TimerScope({ name: 'HttpClient.requestJson' })

    try {
      const response = await timers.withTimeout(
        options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
        (signal) =>
          fetch(options.url, {
            method: options.method ?? 'GET',
            headers: [
              ['Accept', 'application/json'],
              ...optionalHeader(
                'Content-Type',
                optionalWhenLazy(isPresent(options.body), () => 'application/json')
              ),
              ...Object.entries(options.headers ?? {}),
            ],
            body: mapDefined(options.body, JSON.stringify),
            signal,
          }),
        {
          label: 'http.request',
          timeoutMessage: `${this.getErrorPrefix(options.errorContext)}请求超时`,
        }
      )

      if (!response.ok) {
        const detail = await this.readErrorDetail(response)
        if (response.status === 401) {
          if (detail.details?.reason === 'desktop_session_replaced') {
            throw new AppError('SESSION_REPLACED', detail.message, undefined, detail.details)
          }
          if (detail.details?.reason === 'desktop_device_revoked') {
            throw new AppError('DEVICE_REVOKED', detail.message, undefined, detail.details)
          }
          throw new AppError(
            'AUTH',
            `${this.getErrorPrefix(options.errorContext)}登录状态已失效，请重新登录。`
          )
        }
        if (detail.code === 'DESKTOP_OFFLINE_SEAT_OCCUPIED') {
          throw new AppError(detail.code, detail.message, undefined, detail.details ?? {})
        }
        throw new AppError(
          'NETWORK',
          `${this.getErrorPrefix(options.errorContext)}请求失败：${response.status} ${response.statusText}${detail.message ? ` - ${detail.message}` : ''}`
        )
      }

      return (await response.json()) as TResponse
    } catch (error) {
      if (error instanceof AppError) {
        throw error
      }

      if (
        error instanceof DOMException &&
        (error.name === 'AbortError' || error.name === 'TimeoutError')
      ) {
        throw new AppError('TIMEOUT', `${this.getErrorPrefix(options.errorContext)}请求超时`, error)
      }

      throw AppError.from(error, 'NETWORK')
    } finally {
      timers.dispose()
    }
  }

  /** POST JSON 快捷入口。 */
  public async postJson<TResponse>(
    url: string,
    options: Omit<JsonRequestOptions, 'method' | 'url'> = {}
  ): Promise<TResponse> {
    return this.requestJson<TResponse>({
      ...options,
      method: 'POST',
      url,
    })
  }

  /** 读取 Cloud 标准错误信封；未知正文只保留 200 字符用于诊断。 */
  private async readErrorDetail(response: Response): Promise<HttpErrorDetail> {
    try {
      const text = (await response.text()).trim()
      if (!text) return { message: '' }
      try {
        const parsed: unknown = JSON.parse(text)
        if (isObject(parsed) && isObject((parsed as Record<string, unknown>).error)) {
          const error = (parsed as { error: Record<string, unknown> }).error
          if (isString(error.message))
            return {
              code: optionalWhen(isString, error.code),
              message: error.message.slice(0, 200),
              details: optionalWhen(isObject, error.details) as Record<string, unknown> | undefined,
            }
        }
      } catch (error) {
        log.debug('HTTP 错误响应不是标准 JSON 信封，沿用纯文本提示', {
          error: String(error),
        })
      }
      return { message: text.slice(0, 200) }
    } catch (error) {
      log.debug('读取 HTTP 错误响应正文失败，使用空详情', {
        error: String(error),
      })
      return { message: '' }
    }
  }

  /** 给错误信息加上调用方上下文前缀。 */
  private getErrorPrefix(errorContext?: string): string {
    return errorContext ? `${errorContext} ` : ''
  }
}

export type { JsonRequestOptions }
export const httpClient = new HttpClient()
export type { HttpClient }
