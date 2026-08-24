/** 联网搜索 Mod 支持的固定服务闭集；不开放自定义端点或任意 provider。 */
export const WebSearchProviderIds = ['tavily', 'exa', 'brave', 'firecrawl'] as const

export type WebSearchProviderId = (typeof WebSearchProviderIds)[number]

/** 联网搜索密钥只暴露逐服务状态，不把明文从主进程回传 renderer。 */
export interface WebSearchCredentialStatus {
  readonly configuredProviders: readonly WebSearchProviderId[]
  readonly encryptionAvailable: boolean
}

/** 空字符串表示清除；非空值只在主进程内加密后落盘。 */
export interface WebSearchSetApiKeyRequest {
  readonly provider: WebSearchProviderId
  readonly apiKey: string
}
