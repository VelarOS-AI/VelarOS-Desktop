import type { WebSearchProviderId } from '@velaros/ipc'

export { WebSearchModId, WebSearchModVersion } from './identity'

export const WebSearchSettingKeys = Object.freeze({
  provider: 'provider',
  searchDepth: 'searchDepth',
  maxResults: 'maxResults',
  includeAnswer: 'includeAnswer',
})

/** 搜索、深度检索与正文提取共用的固定长超时。 */
export const WebSearchRequestTimeoutMs = 60 * 60 * 1_000

/** 每个固定服务各住一位密文。 */
export const WebSearchCredentialSettingKeys = Object.freeze({
  tavily: '$credential.apiKey.tavily',
  exa: '$credential.apiKey.exa',
  brave: '$credential.apiKey.brave',
  firecrawl: '$credential.apiKey.firecrawl',
} satisfies Record<WebSearchProviderId, string>)

export type WebSearchProviderMode = WebSearchProviderId
export type WebSearchDepth = 'auto' | 'basic' | 'advanced'

export interface WebSearchRuntimeConfig {
  readonly provider: WebSearchProviderMode
  readonly searchDepth: WebSearchDepth
  readonly maxResults: number
  readonly includeAnswer: boolean
  readonly requestTimeoutMs: number
}
