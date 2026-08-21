import { assertSafeHttpFetchUrl, safeFetch } from '@velaros-ai/agent'
import { isEmpty, Log } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import { TimerScope } from '@velaros-ai/core/utils/TimerScope'
import type { ProviderScriptRegistryPort } from '@velaros-ai/model'

import type { WebSearchRuntimeConfig } from '../runtime'

import { type CachedSource, saveCachedSource } from './WebCache'
import { tavilyExtract } from './WebTavily'
import { normalizeSnippet, truncateText } from './WebText'

const WebReadMaxSourceChars = 80_000
const WebReadChunkChars = 1800
const WebReadChunkOverlap = 180
const log = Log.tag('WebReadTool')

/** 将 HTML 粗略剥离成可读文本片段。 */
function stripHtmlToText(html: string): string {
  return normalizeSnippet(
    html
      .replaceAll(/<script[\s\S]*?<\/script>/gi, ' ')
      .replaceAll(/<style[\s\S]*?<\/style>/gi, ' ')
      .replaceAll(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
      .replaceAll(/<[^>]+>/g, ' ')
      .replaceAll(/&nbsp;/gi, ' ')
      .replaceAll(/&amp;/gi, '&')
      .replaceAll(/&lt;/gi, '<')
      .replaceAll(/&gt;/gi, '>')
      .replaceAll(/&quot;/gi, '"')
      .replaceAll(/&#39;/gi, "'")
  )
}

/** 把长正文切成带重叠的连续片段，供 web:read 逐块读取。 */
function splitIntoChunks(text: string, chunkChars = WebReadChunkChars): string[] {
  const normalized = normalizeSnippet(text)
  if (!normalized) return []
  if (normalized.length <= chunkChars) return [normalized]

  const chunks: string[] = []
  const step = Math.max(200, chunkChars - WebReadChunkOverlap)
  let cursor = 0

  // 使用 overlap 让相邻 chunk 之间保留上下文连续性。
  while (cursor < normalized.length) {
    const end = Math.min(normalized.length, cursor + chunkChars)
    chunks.push(normalized.slice(cursor, end))
    if (end >= normalized.length) break
    cursor += step
  }

  return chunks
}

/** fetch 包装：支持超时，并把外部 abortSignal 转接到内部 AbortController。 */
async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number,
  signal?: AbortSignal
): Promise<Response> {
  const timers = new TimerScope({ name: 'WebRead.fetchWithTimeout' })
  try {
    return await timers.withTimeout(
      timeoutMs,
      (abortSignal) => safeFetch(url, { ...init, signal: abortSignal }),
      { signal, timeoutMessage: `Fetch URL 超过 ${timeoutMs}ms 未响应。` }
    )
  } finally {
    timers.dispose()
  }
}

/** 抓取 URL 并返回纯文本；HTML 会先剥标签。 */
async function fetchUrlPlainText(
  url: string,
  timeoutMs: number,
  signal?: AbortSignal
): Promise<string> {
  const response = await fetchWithTimeout(
    url,
    {
      method: 'GET',
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
        Accept: 'text/html,application/json,text/plain;q=0.9,*/*;q=0.8',
      },
      redirect: 'follow',
    },
    timeoutMs,
    signal
  )

  if (!response.ok) {
    throw new AppError('NETWORK', `Fetch URL failed (${response.status})`)
  }

  const contentType = response.headers.get('content-type') || ''
  const body = await response.text()
  if (!body) return ''

  // HTML 走简单文本化；JSON/text 直接归一化空白。
  if (contentType.includes('text/html')) return stripHtmlToText(body)
  return normalizeSnippet(body)
}

/** 确保缓存 source 已加载完整正文和 chunk。 */
export async function loadFullSourceContent(
  providerScriptRegistry: ProviderScriptRegistryPort,
  config: WebSearchRuntimeConfig,
  cached: CachedSource,
  signal?: AbortSignal
): Promise<void> {
  if (cached.fullContent && cached.chunks && !isEmpty(cached.chunks)) return

  if (!(await canAttemptSourceNetworkRead(cached.url))) {
    applyFullSourceContent(cached, cached.snippet)
    return
  }

  let fullText = ''
  try {
    // 优先通过 Tavily extract 获取正文；它比直接抓 HTML 更适合新闻、搜索结果等页面。
    fullText = await tavilyExtract(providerScriptRegistry, config, cached.url, signal)
  } catch (error) {
    if (isAbortError(error) || signal?.aborted) {
      throw error
    }
    // Tavily 失败时仍保留直接抓取兜底，避免单个 extract 故障阻断阅读。
    try {
      fullText = await fetchUrlPlainText(cached.url, config.requestTimeoutMs, signal)
    } catch (fetchError) {
      log.debug('Tavily 提取失败后拉取网页来源文本失败', {
        url: cached.url,
        extractError: error,
        fetchError,
      })
      // 抓取失败时至少保留搜索 snippet，保证 web:read 仍能返回有用内容。
      fullText = cached.snippet
    }
  }

  applyFullSourceContent(cached, fullText || cached.snippet)
}

async function canAttemptSourceNetworkRead(url: string): Promise<boolean> {
  try {
    await assertSafeHttpFetchUrl(url, {
      lookupIpAddresses: async () => [],
    })
    return true
  } catch (error) {
    log.debug('网页来源 URL 安全检查失败，使用搜索片段', { url, error })
    return false
  }
}

function applyFullSourceContent(cached: CachedSource, text: string): void {
  const bounded = truncateText(text, WebReadMaxSourceChars)
  cached.fullContent = bounded
  cached.chunks = splitIntoChunks(bounded)
  cached.updatedAt = Date.now()
  saveCachedSource(cached)
}

function isAbortError(error: any): boolean {
  return error instanceof Error && error.name === 'AbortError'
}
