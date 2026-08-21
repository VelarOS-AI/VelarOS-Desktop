import { AppError } from '@velaros-ai/core/error'
import type { ProviderScriptRegistryPort } from '@velaros-ai/model'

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

const TavilyDefaultBaseUrl = 'https://api.tavily.com'
const WebSearchDefaultMaxResults = 5
const WebSearchMinTimeoutMs = 1_000
const WebSearchDefaultTimeoutMs = 15_000
const WebSearchMaxTimeoutMs = 60_000

let configService: Nullable<WebSearchModSettingsPort> = null
let providerScriptRegistry: Nullable<ProviderScriptRegistryPort> = null
let credentialStore: Nullable<WebSearchCredentialStore> = null

function readString(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value.trim() : fallback
}

function readBoundedInteger(value: unknown, fallback: number, min: number, max: number): number {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.min(max, Math.max(min, Math.round(value)))
    : fallback
}

function normalizeBaseUrl(value: string): string {
  const normalized = value.trim() || TavilyDefaultBaseUrl
  return normalized.endsWith('/') ? normalized.slice(0, -1) : normalized
}

/** 由官方 Mod main service 绑定；工具每次执行现取设置，不缓存用户配置。 */
export function bindWebSearchConfigService(service: WebSearchModSettingsPort): void {
  configService = service
  credentialStore = new WebSearchCredentialStore(service, electronSecureStorage)
}

/**
 * 由 Desktop 组合根把进程唯一 ProviderScriptRegistry 注入 Mod。
 *
 * 这只是 Provider Script 兼容传输端口，不进入 Agent/Kernel 执行主链；工具仍经标准 Mod
 * manifest+bindings 注册，停用 Mod 后从工具面完整退出。
 */
export function bindWebSearchProviderScriptRegistry(registry: ProviderScriptRegistryPort): void {
  providerScriptRegistry = registry
}

export function requireWebSearchProviderScriptRegistry(): ProviderScriptRegistryPort {
  if (!providerScriptRegistry)
    throw new AppError('UNAVAILABLE', '联网搜索 Mod 尚未绑定 Provider Script 传输端口。')
  return providerScriptRegistry
}

export function readWebSearchRuntimeConfig(): WebSearchRuntimeConfig {
  const values = configService?.readModSettings(WebSearchModId) ?? {}
  const envProvider = readString(process.env.VELAROS_WEB_SEARCH_PROVIDER).toLowerCase()
  const storedProvider = readString(values[WebSearchSettingKeys.provider]).toLowerCase()
  const provider: WebSearchProviderMode =
    storedProvider === 'tavily' || (!storedProvider && envProvider === 'tavily')
      ? 'tavily'
      : 'provider-script'
  const providerId = readString(
    values[WebSearchSettingKeys.providerId],
    !envProvider || envProvider === 'provider-script' || envProvider === 'tavily' ? '' : envProvider
  )
  const searchDepthValue = readString(values[WebSearchSettingKeys.searchDepth]).toLowerCase()
  const searchDepth: WebSearchDepth =
    searchDepthValue === 'basic' || searchDepthValue === 'advanced' ? searchDepthValue : 'auto'

  return Object.freeze({
    provider,
    providerId,
    baseUrl: normalizeBaseUrl(
      readString(values[WebSearchSettingKeys.baseUrl], process.env.TAVILY_BASE_URL)
    ),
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

export function readWebSearchApiKey(): string {
  return credentialStore?.read() || readString(process.env.TAVILY_API_KEY)
}

export function getWebSearchCredentialStatus(): {
  readonly configured: boolean
  readonly encryptionAvailable: boolean
} {
  return (
    credentialStore?.status() ?? {
      configured: false,
      encryptionAvailable: electronSecureStorage.isEncryptionAvailable(),
    }
  )
}

export function saveWebSearchApiKey(apiKey: string): void {
  if (!configService) throw new AppError('UNAVAILABLE', '联网搜索 Mod 配置服务尚未就绪。')
  credentialStore?.save(apiKey)
}
