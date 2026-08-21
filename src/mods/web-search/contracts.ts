export { WebSearchModId, WebSearchModVersion } from './identity'

export const WebSearchSettingKeys = Object.freeze({
  provider: 'provider',
  providerId: 'providerId',
  baseUrl: 'baseUrl',
  searchDepth: 'searchDepth',
  maxResults: 'maxResults',
  includeAnswer: 'includeAnswer',
  requestTimeoutMs: 'requestTimeoutMs',
  encryptedApiKey: '$credential.apiKey',
})

export type WebSearchProviderMode = 'provider-script' | 'tavily'
export type WebSearchDepth = 'auto' | 'basic' | 'advanced'

export interface WebSearchRuntimeConfig {
  readonly provider: WebSearchProviderMode
  readonly providerId: string
  readonly baseUrl: string
  readonly searchDepth: WebSearchDepth
  readonly maxResults: number
  readonly includeAnswer: boolean
  readonly requestTimeoutMs: number
}
