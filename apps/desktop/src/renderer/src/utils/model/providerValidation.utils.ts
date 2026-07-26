import { isBlank, isObject, Log, toNullable } from '@velaros-ai/core'
import type {
  AgentProviderAdapterConfig,
  AgentProviderRuntimeConfig,
  ChatProviderId,
} from '@velaros-ai/model-runtime/contracts'

import { getDesktopModelProviderPreset } from '@shared/model/DesktopModelCatalog'
import { createLocalStorageJsonStore } from '@utils/storage'

export type CachedProviderValidation = {
  status: 'valid' | 'invalid'
  message: Nullable<string>
  validatedAt: number
}

export type ProviderRuntimeValidationMessages = {
  customAdapterMissing?: string
}

const ProviderValidationCacheStorageKey = 'velaros.provider-validation-cache.v1'
const log = Log.tag('provider-validation-cache')
const providerValidationCacheStore = createLocalStorageJsonStore<
  Record<string, CachedProviderValidation>
>({
  key: ProviderValidationCacheStorageKey,
  fallback: {},
  normalize: (value) =>
    value && isObject(value) ? (value as Record<string, CachedProviderValidation>) : {},
  log,
  readErrorMessage: '读取 provider 校验缓存失败，使用空缓存',
  writeErrorMessage: '写入 provider 校验缓存失败',
})

export function normalizeBaseURL(baseURL: string): string {
  return baseURL.endsWith('/') ? baseURL.slice(0, -1) : baseURL
}

export async function validateProviderRuntimeConfig(
  runtimeConfig: AgentProviderRuntimeConfig,
  messages: ProviderRuntimeValidationMessages = {}
): Promise<{ ok: boolean; message: Nullable<string> }> {
  const preset = getDesktopModelProviderPreset(runtimeConfig.provider, [runtimeConfig])
  if (preset.validationKind === 'custom-adapter-source') {
    const hasAdapterSource = !isBlank(runtimeConfig.adapter?.source ?? '')
    if (!hasAdapterSource)
      return {
        ok: false,
        message: messages.customAdapterMissing ?? 'Upload the Custom Adapter JS file first.',
      }
  }

  if (!runtimeConfig.enabled || (isBlank(runtimeConfig.apiKey) && !preset.apiKeyOptional))
    return { ok: false, message: null }

  const { rendererIpc } = await import('@/ipc')
  const result = await rendererIpc.settings.validateProviderRuntime({
    provider: runtimeConfig.provider,
    apiKey: runtimeConfig.apiKey,
    baseURL: normalizeBaseURL(runtimeConfig.baseURL),
    defaultModel: runtimeConfig.defaultModel,
    adapter: runtimeConfig.adapter,
  })

  if (!result.ok)
    return {
      ok: false,
      message: result.error.message,
    }

  return result.data
}

export function getProviderValidationSignature(
  provider: ChatProviderId,
  apiKey: string,
  baseURL: string,
  adapter?: LooseOptional<AgentProviderAdapterConfig>
): string {
  const adapterSource = adapter?.source?.trim() ?? ''
  return JSON.stringify({
    provider,
    apiKey: apiKey.trim(),
    baseURL: normalizeBaseURL(baseURL.trim()),
    adapter: isBlank(adapterSource)
      ? null
      : {
          providerId: adapter?.providerId?.trim() ?? '',
          filename: adapter?.filename?.trim() ?? '',
          sourceHash: hashValidationSignatureText(adapterSource),
        },
  })
}

function hashValidationSignatureText(value: string): string {
  let hash = 2166136261
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  return (hash >>> 0).toString(16).padStart(8, '0')
}

function readProviderValidationCache(): Record<string, CachedProviderValidation> {
  return providerValidationCacheStore.read()
}

function writeProviderValidationCache(cache: Record<string, CachedProviderValidation>): void {
  providerValidationCacheStore.write(cache)
}

export function getCachedProviderValidation(signature: string): Nullable<CachedProviderValidation> {
  return toNullable(readProviderValidationCache()[signature])
}

export function rememberProviderValidation(
  signature: string,
  status: CachedProviderValidation['status'],
  message: Nullable<string>
): void {
  const cache = readProviderValidationCache()
  cache[signature] = {
    status,
    message,
    validatedAt: Date.now(),
  }
  writeProviderValidationCache(cache)
}
