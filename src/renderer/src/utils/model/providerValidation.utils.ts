import { isBlank, isObject, Log, toNullable } from '@velaros-ai/core'
import type { AgentProviderRuntimeConfig, ChatProviderId } from '@velaros-ai/model/contracts'

import { getDesktopModelProviderPreset } from '@shared/model/DesktopModelCatalog'
import { rendererIpc } from '@/ipc'
import { createLocalStorageJsonStore } from '@/utils/storage'

type CachedProviderValidation = {
  status: 'valid' | 'invalid'
  message: Nullable<string>
  validatedAt: number
}

const ProviderValidationCacheStorageKey = 'velaros.provider-validation-cache.v1'
const log = Log.tag('provider-validation-cache')
// 同一 renderer 写 localStorage 不会产生 storage 事件；用 revision 显式唤醒已挂载的模型选择器。
let providerValidationRevision = 0
const providerValidationListeners = new Set<() => void>()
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

function normalizeBaseURL(baseURL: string): string {
  return baseURL.endsWith('/') ? baseURL.slice(0, -1) : baseURL
}

export async function validateProviderRuntimeConfig(
  runtimeConfig: AgentProviderRuntimeConfig
): Promise<{ ok: boolean; message: Nullable<string> }> {
  const preset = getDesktopModelProviderPreset(runtimeConfig.provider, [runtimeConfig])
  if (!runtimeConfig.enabled || (isBlank(runtimeConfig.apiKey) && !preset.apiKeyOptional))
    return { ok: false, message: null }

  const result = await rendererIpc.settings.validateProviderRuntime({
    provider: runtimeConfig.provider,
    apiKey: runtimeConfig.apiKey,
    baseURL: normalizeBaseURL(runtimeConfig.baseURL),
    defaultModel: runtimeConfig.defaultModel,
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
  baseURL: string
): string {
  return JSON.stringify({
    provider,
    apiKey: apiKey.trim(),
    baseURL: normalizeBaseURL(baseURL.trim()),
  })
}

function readProviderValidationCache(): Record<string, CachedProviderValidation> {
  return providerValidationCacheStore.read()
}

function writeProviderValidationCache(cache: Record<string, CachedProviderValidation>): void {
  providerValidationCacheStore.write(cache)
}

export function getProviderValidationRevision(): number {
  return providerValidationRevision
}

export function subscribeProviderValidation(listener: () => void): () => void {
  providerValidationListeners.add(listener)
  return () => providerValidationListeners.delete(listener)
}

function publishProviderValidationChange(): void {
  providerValidationRevision += 1
  for (const listener of providerValidationListeners) listener()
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
  publishProviderValidationChange()
}
