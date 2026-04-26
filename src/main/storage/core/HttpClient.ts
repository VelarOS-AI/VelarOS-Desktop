import { AppError } from '@shared/error'
import { Singleton } from './Singleton'

const DEFAULT_TIMEOUT_MS = 30_000

interface JsonRequestOptions {
  url: string
  method?: 'DELETE' | 'GET' | 'PATCH' | 'POST' | 'PUT'
  headers?: Record<string, string>
  body?: unknown
  timeoutMs?: number
  errorContext?: string
}

class HttpClient extends Singleton {
  constructor() {
    super()
  }

  async requestJson<TResponse>(options: JsonRequestOptions): Promise<TResponse> {
    const controller = new AbortController()
    const timeoutId = setTimeout(() => controller.abort(), options.timeoutMs ?? DEFAULT_TIMEOUT_MS)

    try {
      const response = await fetch(options.url, {
        method: options.method ?? 'GET',
        headers: {
          Accept: 'application/json',
          ...(options.body === undefined ? {} : { 'Content-Type': 'application/json' }),
          ...(options.headers ?? {}),
        },
        body: options.body === undefined ? undefined : JSON.stringify(options.body),
        signal: controller.signal,
      })

      if (!response.ok) {
        const detail = await this.readErrorText(response)
        throw new AppError(
          'NETWORK',
          `${this.getErrorPrefix(options.errorContext)}请求失败：${response.status} ${response.statusText}${detail ? ` - ${detail}` : ''}`
        )
      }

      return (await response.json()) as TResponse
    } catch (error) {
      if (error instanceof AppError) {
        throw error
      }

      if (error instanceof DOMException && error.name === 'AbortError') {
        throw new AppError('TIMEOUT', `${this.getErrorPrefix(options.errorContext)}请求超时`, error)
      }

      throw AppError.from(error, 'NETWORK')
    } finally {
      clearTimeout(timeoutId)
    }
  }

  async postJson<TResponse>(
    url: string,
    options: Omit<JsonRequestOptions, 'method' | 'url'> = {}
  ): Promise<TResponse> {
    return this.requestJson<TResponse>({
      ...options,
      method: 'POST',
      url,
    })
  }

  private async readErrorText(response: Response): Promise<string> {
    try {
      const text = (await response.text()).trim()
      return text ? text.slice(0, 200) : ''
    } catch {
      return ''
    }
  }

  private getErrorPrefix(errorContext?: string): string {
    return errorContext ? `${errorContext} ` : ''
  }
}

export type { JsonRequestOptions }
export const httpClient = new HttpClient()
export type { HttpClient }
