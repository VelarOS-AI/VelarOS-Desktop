import {
  isArray,
  isNotNull,
  isNumber,
  isObject,
  isString,
  optionalWhen,
  optionalWhenLazy,
  trimmedStringOrEmpty,
} from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import type {
  ChatProviderId,
  ProviderScriptRegistryPort,
} from '@velaros-ai/model-runtime'

import { env } from '../../../EnvSchema'

import { normalizeSnippet, truncateText } from './WebText'

type TavilySearchDepth = 'basic' | 'advanced'
type TavilyTransport = { kind: 'provider-script'; provider?: ChatProviderId } | { kind: 'tavily' }

interface TavilySearchResult {
  title: string
  url: string
  content: string
  score: number
}

interface TavilySearchResponse {
  query: string
  answer?: string
  source: 'provider_script_tavily' | 'tavily'
  results: TavilySearchResult[]
}

interface RawTavilySearchResponse {
  query?: any
  answer?: any
  results?: any
}

interface RawTavilyExtractResponse {
  results?: Array<{
    url?: string
    raw_content?: string
    content?: string
  }>
}

const TavilyErrorBodyMaxChars = 900
const TavilyDefaultBaseUrl = 'https://api.tavily.com'
const WebSearchProviderEnvName = 'VELAROS_WEB_SEARCH_PROVIDER'

/** 按环境变量选择已注入 provider script 或直连 Tavily；留空默认走脚本。 */
function resolveTavilyTransport(
  providerScriptRegistry: Pick<ProviderScriptRegistryPort, 'supportsProvider'>
): TavilyTransport {
  const configured = String(process.env[WebSearchProviderEnvName] || '')
    .trim()
    .toLowerCase()

  if (!configured || configured === 'provider-script') return { kind: 'provider-script' }
  if (configured === 'tavily') return { kind: 'tavily' }

  const provider = configured as ChatProviderId
  if (providerScriptRegistry.supportsProvider(provider))
    return { kind: 'provider-script', provider }

  throw new AppError(
    'VALIDATION',
    `${WebSearchProviderEnvName} must be "provider-script", "tavily", or an injected provider id.`
  )
}

function getTavilyApiKey(): string {
  return env.TAVILY_API_KEY.trim()
}

function getTavilyBaseUrl(): string {
  const configured = env.TAVILY_BASE_URL.trim() || TavilyDefaultBaseUrl
  return configured.endsWith('/') ? configured.slice(0, -1) : configured
}

/** 调用 Tavily；脚本模式走注入能力，tavily 模式要求外部提供 Tavily API key。 */
async function fetchTavily<T>(
  providerScriptRegistry: ProviderScriptRegistryPort,
  path: '/api/tavily/search' | '/api/tavily/extract',
  body: Record<string, any>,
  signal?: AbortSignal,
  transport: TavilyTransport = resolveTavilyTransport(providerScriptRegistry)
): Promise<T> {
  return transport.kind === 'tavily'
    ? fetchTavilyApi<T>(path, body, signal)
    : fetchTavilyProviderScript<T>(providerScriptRegistry, path, body, signal, transport.provider)
}

/** 通过本地 provider script 调用 Tavily，登录、JWT 和签名链路由脚本实现。 */
async function fetchTavilyProviderScript<T>(
  providerScriptRegistry: Pick<
    ProviderScriptRegistryPort,
    'fetchTavily' | 'listProviderManifests'
  >,
  path: '/api/tavily/search' | '/api/tavily/extract',
  body: Record<string, any>,
  signal?: AbortSignal,
  provider?: ChatProviderId
): Promise<T> {
  try {
    const selectedProvider = provider ?? providerScriptRegistry.listProviderManifests()[0]?.id
    if (!selectedProvider) {
      throw new AppError('VALIDATION', 'No injected provider supports web search.')
    }
    return (await providerScriptRegistry.fetchTavily(path, body, selectedProvider, signal)) as T
  } catch (error) {
    throw new AppError(
      'NETWORK',
      `Provider script Tavily request failed: ${AppError.getMessage(error)}`,
      error
    )
  }
}

/** 调用 Tavily API，供选择 tavily provider 时使用。 */
async function fetchTavilyApi<T>(
  path: '/api/tavily/search' | '/api/tavily/extract',
  body: Record<string, any>,
  signal?: AbortSignal
): Promise<T> {
  const apiKey = getTavilyApiKey()
  if (!apiKey) {
    throw new AppError(
      'VALIDATION',
      'Tavily API key is required when VELAROS_WEB_SEARCH_PROVIDER=tavily. Set TAVILY_API_KEY, or use an injected provider script.'
    )
  }

  const endpoint = path.endsWith('/extract') ? '/extract' : '/search'
  const response = await fetch(`${getTavilyBaseUrl()}${endpoint}`, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      ...body,
      api_key: apiKey,
    }),
    signal,
  })

  if (!response.ok) {
    const text = await response.text().catch(() => '')
    const detail = text ? `: ${truncateText(normalizeSnippet(text), TavilyErrorBodyMaxChars)}` : ''
    throw new AppError('NETWORK', `Tavily request failed (${response.status})${detail}`)
  }

  try {
    return (await response.json()) as T
  } catch (error) {
    throw new AppError('NETWORK', 'Tavily response was not valid JSON.', error)
  }
}

/** 搜索网页，返回 Tavily 的 AI-oriented snippets。 */
export async function tavilySearch(
  providerScriptRegistry: ProviderScriptRegistryPort,
  query: string,
  depth: TavilySearchDepth,
  maxResults: number,
  signal?: AbortSignal
): Promise<TavilySearchResponse> {
  const transport = resolveTavilyTransport(providerScriptRegistry)
  const payload = await fetchTavily<RawTavilySearchResponse>(
    providerScriptRegistry,
    '/api/tavily/search',
    {
      query,
      search_depth: depth,
      include_answer: true,
      max_results: maxResults,
    },
    signal,
    transport
  )

  const rawAnswer = optionalWhen(isString, payload.answer)

  return {
    query: normalizeSnippet(isString(payload.query) ? payload.query : query),
    answer: optionalWhenLazy(rawAnswer, () => normalizeSnippet(rawAnswer!)),
    source: transport.kind === 'tavily' ? 'tavily' : 'provider_script_tavily',
    results: normalizeTavilySearchResults(payload.results),
  }
}

/** 抽取单个网页正文，供 web_read 读取更完整 source 内容。 */
export async function tavilyExtract(
  providerScriptRegistry: ProviderScriptRegistryPort,
  url: string,
  signal?: AbortSignal
): Promise<string> {
  const payload = await fetchTavily<RawTavilyExtractResponse>(
    providerScriptRegistry,
    '/api/tavily/extract',
    {
      urls: [url],
      include_images: false,
      extract_depth: 'basic',
    },
    signal
  )
  const first = payload.results?.[0]
  return normalizeSnippet(first?.raw_content || first?.content || '')
}

function normalizeTavilySearchResults(results: any): TavilySearchResult[] {
  if (!isArray(results)) return []

  return results
    .map((item) => {
      if (!item || !isObject(item)) return null

      const record = item as {
        title?: unknown
        url?: unknown
        content?: unknown
        score?: unknown
      }
      const title = isString(record.title) ? normalizeSnippet(record.title) : ''
      const url = trimmedStringOrEmpty(record.url)
      const content = isString(record.content) ? normalizeSnippet(record.content) : ''
      const rawScore = isNumber(record.score) ? record.score : 0
      const score = Number.isFinite(rawScore) ? rawScore : 0

      if (!url || !content) return null

      return {
        title: title || url,
        url,
        content,
        score,
      }
    })
    .filter((item): item is TavilySearchResult => isNotNull(item))
}
