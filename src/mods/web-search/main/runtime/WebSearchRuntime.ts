import { AppError } from '@velaros-ai/core/error'

import { type WebSearchProviderId,WebSearchProviderIds } from '@velaros/ipc'

import { electronSecureStorage } from '../../../../main/storage/core/SecureStorage'
import {
  type WebSearchDepth,
  WebSearchModId,
  type WebSearchProviderMode,
  type WebSearchRuntimeConfig,
  WebSearchSettingKeys,
} from '../../contracts'

import { WebSearchCredentialStore, type WebSearchModSettingsPort } from './WebSearchCredentialStore'

export type { WebSearchDepth, WebSearchProviderMode, WebSearchRuntimeConfig } from '../../contracts'
export { WebSearchSettingKeys } from '../../contracts'

const WebSearchDefaultMaxResults = 5
const WebSearchMinTimeoutMs = 1_000
const WebSearchDefaultTimeoutMs = 15_000
const WebSearchMaxTimeoutMs = 60_000

let configService: Nullable<WebSearchModSettingsPort> = null
let credentialStore: Nullable<WebSearchCredentialStore> = null

function readString(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value.trim() : fallback
}

function readBoundedInteger(value: unknown, fallback: number, min: number, max: number): number {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.min(max, Math.max(min, Math.round(value)))
    : fallback
}

/** 由官方 Mod main service 绑定；工具每次执行现取设置，不缓存用户配置。 */
export function bindWebSearchConfigService(service: WebSearchModSettingsPort): void {
  configService = service
  credentialStore = new WebSearchCredentialStore(service, electronSecureStorage)
}

export function readWebSearchRuntimeConfig(): WebSearchRuntimeConfig {
  const values = configService?.readModSettings(WebSearchModId) ?? {}
  const envProvider = readString(process.env.VELAROS_WEB_SEARCH_PROVIDER).toLowerCase()
  const storedProvider = readString(values[WebSearchSettingKeys.provider]).toLowerCase()
  const selectedProvider = storedProvider || envProvider
  const provider: WebSearchProviderMode = WebSearchProviderIds.includes(
    selectedProvider as WebSearchProviderId
  )
    ? (selectedProvider as WebSearchProviderMode)
    : 'tavily'
  const searchDepthValue = readString(values[WebSearchSettingKeys.searchDepth]).toLowerCase()
  const searchDepth: WebSearchDepth =
    searchDepthValue === 'basic' || searchDepthValue === 'advanced' ? searchDepthValue : 'auto'

  return Object.freeze({
    provider,
    searchDepth,
    maxResults: readBoundedInteger(
      values[WebSearchSettingKeys.maxResults],
      WebSearchDefaultMaxResults,
      1,
      8
    ),
    includeAnswer: values[WebSearchSettingKeys.includeAnswer] !== false,
    requestTimeoutMs: readBoundedInteger(
      values[WebSearchSettingKeys.requestTimeoutMs],
      WebSearchDefaultTimeoutMs,
      WebSearchMinTimeoutMs,
      WebSearchMaxTimeoutMs
    ),
  })
}

const WebSearchProviderEnvironmentKeys = Object.freeze({
  tavily: 'TAVILY_API_KEY',
  exa: 'EXA_API_KEY',
  brave: 'BRAVE_SEARCH_API_KEY',
  firecrawl: 'FIRECRAWL_API_KEY',
} satisfies Record<WebSearchProviderId, string>)

export function readWebSearchApiKey(provider: WebSearchProviderId): string {
  return (
    credentialStore?.read(provider) ||
    readString(process.env[WebSearchProviderEnvironmentKeys[provider]])
  )
}

export function getWebSearchCredentialStatus(): {
  readonly configuredProviders: readonly WebSearchProviderId[]
  readonly encryptionAvailable: boolean
} {
  return (
    credentialStore?.status() ?? {
      configuredProviders: [],
      encryptionAvailable: electronSecureStorage.isEncryptionAvailable(),
    }
  )
}

export function saveWebSearchApiKey(provider: WebSearchProviderId, apiKey: string): void {
  if (!configService) throw new AppError('UNAVAILABLE', '联网搜索 Mod 配置服务尚未就绪。')
  credentialStore?.save(provider, apiKey)
}
