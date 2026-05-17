import { getChatProviderPreset, getModelProviderManifest } from '@shared/constants/chat'
import type { AgentProviderRuntimeConfig, ChatProviderId } from '@shared/types'
import { rendererIpc } from '@/ipc'

export type CachedProviderValidation = {
  status: 'valid' | 'invalid'
  message: Nullable<string>
  validatedAt: number
}

export type ProviderRuntimeValidationMessages = {
  customAdapterMissing?: string
}

const ProviderValidationCacheStorageKey = 'velaros.provider-validation-cache.v1'
const log = typeof Log === 'undefined' ? null : Log.tag('provider-validation-cache')

export function normalizeBaseURL(baseURL: string): string {
  return baseURL.endsWith('/') ? baseURL.slice(0, -1) : baseURL
}

export async function validateProviderRuntimeConfig(
  runtimeConfig: AgentProviderRuntimeConfig,
  messages: ProviderRuntimeValidationMessages = {}
): Promise<{ ok: boolean; message: Nullable<string> }> {
  if (getModelProviderManifest(runtimeConfig.provider).validationKind === 'custom-adapter-source') {
    const hasAdapterSource = !(runtimeConfig.adapter?.source ?? '').isBlank
    return {
      ok: hasAdapterSource,
      message: hasAdapterSource
        ? null
        : (messages.customAdapterMissing ?? 'Upload the Custom Adapter JS file first.'),
    }
  }

  const preset = getChatProviderPreset(runtimeConfig.provider)
  if (!runtimeConfig.enabled || (runtimeConfig.apiKey.isBlank && !preset.apiKeyOptional)) {
    return { ok: false, message: null }
  }

  const result = await rendererIpc.settings.validateProviderRuntime({
    provider: runtimeConfig.provider,
    apiKey: runtimeConfig.apiKey,
    baseURL: normalizeBaseURL(runtimeConfig.baseURL),
    defaultModel: runtimeConfig.defaultModel,
  })

  if (!result.ok) {
    return {
      ok: false,
      message: result.error.message,
    }
  }

  return result.data
}

export function getProviderValidationSignature(
  provider: ChatProviderId,
  apiKey: string,
  baseURL: string
): string {
  return JSON.stringify({
    provider,
    apiKey: apiKey.trim(),
    baseURL: normalizeBaseURL(baseURL.trim()),
  })
}

function readProviderValidationCache(): Record<string, CachedProviderValidation> {
  try {
    const raw = window.localStorage.getItem(ProviderValidationCacheStorageKey)
    if (!raw) {
      return {}
    }

    const parsed = JSON.parse(raw) as Record<string, CachedProviderValidation>
    return parsed && typeof parsed === 'object' ? parsed : {}
  } catch (error) {
    log?.debug('读取 provider 校验缓存失败，使用空缓存', {
      error: String(error),
    })
    return {}
  }
}

function writeProviderValidationCache(cache: Record<string, CachedProviderValidation>): void {
  window.localStorage.setItem(ProviderValidationCacheStorageKey, JSON.stringify(cache))
}

export function getCachedProviderValidation(signature: string): Nullable<CachedProviderValidation> {
  return (<T,>(value: T) => (isPresent(value) ? value : null))(readProviderValidationCache()[signature])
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
