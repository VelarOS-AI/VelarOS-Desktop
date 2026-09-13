import { isNonBlankString, optionalWhen } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import { TimerScope } from '@velaros-ai/core/utils/TimerScope'

import type {
  WebSearchDepth,
  WebSearchProviderMode,
  WebSearchRuntimeConfig,
} from '../runtime'
import { readWebSearchApiKey } from '../runtime'

import { normalizeSnippet, truncateText } from './WebText'

interface WebProviderSearchResult {
  title: string
  url: string
  content: string
  score: number
}

export interface WebProviderSearchResponse {
  query: string
  answer?: string
  source: WebSearchProviderMode
  results: WebProviderSearchResult[]
}

const ProviderErrorBodyMaxChars = 900

const ProviderLabels = Object.freeze({
  tavily: 'Tavily',
  exa: 'Exa',
  brave: 'Brave Search',
  firecrawl: 'Firecrawl',
} satisfies Record<WebSearchProviderMode, string>)

function asRecord(value: unknown): Nullable<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

function asRecords(value: unknown): ReadonlyArray<Record<string, unknown>> {
  return Array.isArray(value)
    ? value.map(asRecord).filter((item): item is Record<string, unknown> => item !== null)
    : []
}

function text(value: unknown): string {
  return typeof value === 'string' ? normalizeSnippet(value) : ''
}

function texts(value: unknown): readonly string[] {
  return Array.isArray(value) ? value.map(text).filter(Boolean) : []
}

function numeric(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

function rankScore(index: number, count: number): number {
  return Math.max(0.2, 1 - index / Math.max(2, count + 1))
}

function requireProviderApiKey(provider: WebSearchProviderMode): string {
  const apiKey = readWebSearchApiKey(provider)
  if (apiKey) return apiKey
  throw new AppError(
    'VALIDATION',
    `${ProviderLabels[provider]} 需要 API key；请在「设置 → 联网搜索」中配置。`
  )
}

async function fetchProviderJson<T>(
  provider: WebSearchProviderMode,
  url: string,
  init: RequestInit,
  timeoutMs: number,
  signal?: AbortSignal
): Promise<T> {
  const timers = new TimerScope({ name: `WebSearch.${provider}` })
  let response: Response
  try {
    response = await timers.withTimeout(
      timeoutMs,
      (abortSignal) => fetch(url, { ...init, signal: abortSignal }),
      {
        signal,
        timeoutMessage: `${ProviderLabels[provider]} 请求超过 ${timeoutMs}ms 未响应。`,
      }
    )
  } finally {
    timers.dispose()
  }

  if (!response.ok) {
    const body = await response.text().catch(() => '')
    const detail = body
      ? `: ${truncateText(normalizeSnippet(body), ProviderErrorBodyMaxChars)}`
      : ''
    throw new AppError(
      'NETWORK',
      `${ProviderLabels[provider]} request failed (${response.status})${detail}`
    )
  }

  try {
    return (await response.json()) as T
  } catch (error) {
    throw new AppError(
      'NETWORK',
      `${ProviderLabels[provider]} response was not valid JSON.`,
      error
    )
  }
}

function jsonPost(apiKeyHeaders: Record<string, string>, body: unknown): RequestInit {
  return {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      ...apiKeyHeaders,
    },
    body: JSON.stringify(body),
  }
}

async function searchTavily(
  config: WebSearchRuntimeConfig,
  query: string,
  depth: Exclude<WebSearchDepth, 'auto'>,
  maxResults: number,
  signal?: AbortSignal
): Promise<WebProviderSearchResponse> {
  const payload = await fetchProviderJson<Record<string, unknown>>(
    'tavily',
    'https://api.tavily.com/search',
    jsonPost(
      { Authorization: `Bearer ${requireProviderApiKey('tavily')}` },
      {
        query,
        search_depth: depth,
        include_answer: config.includeAnswer,
        max_results: maxResults,
      }
    ),
    config.requestTimeoutMs,
    signal
  )
  const rawResults = asRecords(payload.results)
  return {
    query: text(payload.query) || normalizeSnippet(query),
    answer: optionalWhen(isNonBlankString, text(payload.answer)),
    source: 'tavily',
    results: rawResults
      .map((item, index) => {
        const url = text(item.url)
        const content = text(item.content)
        if (!url || !content) return null
        return {
          title: text(item.title) || url,
          url,
          content,
          score: numeric(item.score, rankScore(index, rawResults.length)),
        }
      })
      .filter((item): item is WebProviderSearchResult => item !== null),
  }
}

async function searchExa(
  config: WebSearchRuntimeConfig,
  query: string,
  depth: Exclude<WebSearchDepth, 'auto'>,
  maxResults: number,
  signal?: AbortSignal
): Promise<WebProviderSearchResponse> {
  const payload = await fetchProviderJson<Record<string, unknown>>(
    'exa',
    'https://api.exa.ai/search',
    jsonPost(
      { 'x-api-key': requireProviderApiKey('exa') },
      {
        query,
        numResults: maxResults,
        type: depth === 'advanced' ? 'auto' : 'fast',
        contents: { highlights: { maxCharacters: 1_200 } },
      }
    ),
    config.requestTimeoutMs,
    signal
  )
  const rawResults = asRecords(payload.results)
  return {
    query: normalizeSnippet(query),
    source: 'exa',
    results: rawResults
      .map((item, index) => {
        const url = text(item.url)
        const content = texts(item.highlights).join(' ') || text(item.text) || text(item.title)
        if (!url || !content) return null
        return {
          title: text(item.title) || url,
          url,
          content,
          score: numeric(item.score, rankScore(index, rawResults.length)),
        }
      })
      .filter((item): item is WebProviderSearchResult => item !== null),
  }
}

async function searchBrave(
  config: WebSearchRuntimeConfig,
  query: string,
  maxResults: number,
  signal?: AbortSignal
): Promise<WebProviderSearchResponse> {
  const endpoint = new URL('https://api.search.brave.com/res/v1/web/search')
  endpoint.searchParams.set('q', query)
  endpoint.searchParams.set('count', String(maxResults))
  endpoint.searchParams.set('extra_snippets', 'true')
  endpoint.searchParams.set('safesearch', 'moderate')
  const payload = await fetchProviderJson<Record<string, unknown>>(
    'brave',
    endpoint.toString(),
    {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        'X-Subscription-Token': requireProviderApiKey('brave'),
      },
    },
    config.requestTimeoutMs,
    signal
  )
  const web = asRecord(payload.web)
  const rawResults = asRecords(web?.results)
  return {
    query: text(asRecord(payload.query)?.original) || normalizeSnippet(query),
    source: 'brave',
    results: rawResults
      .map((item, index) => {
        const url = text(item.url)
        const content = [text(item.description), ...texts(item.extra_snippets)]
          .filter(Boolean)
          .join(' ')
        if (!url || !content) return null
        return {
          title: text(item.title) || url,
          url,
          content,
          score: rankScore(index, rawResults.length),
        }
      })
      .filter((item): item is WebProviderSearchResult => item !== null),
  }
}

async function searchFirecrawl(
  config: WebSearchRuntimeConfig,
  query: string,
  maxResults: number,
  signal?: AbortSignal
): Promise<WebProviderSearchResponse> {
  const payload = await fetchProviderJson<Record<string, unknown>>(
    'firecrawl',
    'https://api.firecrawl.dev/v2/search',
    jsonPost(
      { Authorization: `Bearer ${requireProviderApiKey('firecrawl')}` },
      {
        query,
        limit: maxResults,
        sources: ['web'],
        timeout: config.requestTimeoutMs,
        ignoreInvalidURLs: true,
        highlights: true,
      }
    ),
    config.requestTimeoutMs,
    signal
  )
  const data = asRecord(payload.data)
  const rawResults = asRecords(data?.web)
  return {
    query: normalizeSnippet(query),
    source: 'firecrawl',
    results: rawResults
      .map((item, index) => {
        const url = text(item.url)
        const content =
          texts(item.highlights).join(' ') ||
          text(item.description) ||
          text(item.markdown) ||
          text(item.title)
        if (!url || !content) return null
        return {
          title: text(item.title) || url,
          url,
          content,
          score: rankScore(index, rawResults.length),
        }
      })
      .filter((item): item is WebProviderSearchResult => item !== null),
  }
}

/** 固定服务里只有 Tavily/Exa 有有意义的快速/深度两档。 */
export function webSearchProviderSupportsDepth(provider: WebSearchProviderMode): boolean {
  return provider === 'tavily' || provider === 'exa'
}

export async function searchWeb(
  config: WebSearchRuntimeConfig,
  query: string,
  depth: Exclude<WebSearchDepth, 'auto'>,
  maxResults: number,
  signal?: AbortSignal
): Promise<WebProviderSearchResponse> {
  switch (config.provider) {
    case 'tavily':
      return searchTavily(config, query, depth, maxResults, signal)
    case 'exa':
      return searchExa(config, query, depth, maxResults, signal)
    case 'brave':
      return searchBrave(config, query, maxResults, signal)
    case 'firecrawl':
      return searchFirecrawl(config, query, maxResults, signal)
  }
}

async function extractTavily(
  config: WebSearchRuntimeConfig,
  url: string,
  signal?: AbortSignal
): Promise<string> {
  const payload = await fetchProviderJson<Record<string, unknown>>(
    'tavily',
    'https://api.tavily.com/extract',
    jsonPost(
      { Authorization: `Bearer ${requireProviderApiKey('tavily')}` },
      { urls: [url], include_images: false, extract_depth: 'basic', format: 'markdown' }
    ),
    config.requestTimeoutMs,
    signal
  )
  const first = asRecords(payload.results)[0]
  return text(first?.raw_content) || text(first?.content)
}

async function extractExa(
  config: WebSearchRuntimeConfig,
  url: string,
  signal?: AbortSignal
): Promise<string> {
  const payload = await fetchProviderJson<Record<string, unknown>>(
    'exa',
    'https://api.exa.ai/contents',
    jsonPost(
      { 'x-api-key': requireProviderApiKey('exa') },
      { urls: [url], text: { maxCharacters: 80_000 } }
    ),
    config.requestTimeoutMs,
    signal
  )
  return text(asRecords(payload.results)[0]?.text)
}

async function extractFirecrawl(
  config: WebSearchRuntimeConfig,
  url: string,
  signal?: AbortSignal
): Promise<string> {
  const payload = await fetchProviderJson<Record<string, unknown>>(
    'firecrawl',
    'https://api.firecrawl.dev/v2/scrape',
    jsonPost(
      { Authorization: `Bearer ${requireProviderApiKey('firecrawl')}` },
      {
        url,
        formats: ['markdown'],
        onlyMainContent: true,
        timeout: config.requestTimeoutMs,
      }
    ),
    config.requestTimeoutMs,
    signal
  )
  return text(asRecord(payload.data)?.markdown)
}

/**
 * 当前服务自己的正文提取能力；Brave Search 只负责检索，返回空串让调用方走安全直抓兜底。
 */
export async function extractWebPage(
  config: WebSearchRuntimeConfig,
  url: string,
  signal?: AbortSignal
): Promise<string> {
  switch (config.provider) {
    case 'tavily':
      return extractTavily(config, url, signal)
    case 'exa':
      return extractExa(config, url, signal)
    case 'firecrawl':
      return extractFirecrawl(config, url, signal)
    case 'brave':
      return ''
  }
}
