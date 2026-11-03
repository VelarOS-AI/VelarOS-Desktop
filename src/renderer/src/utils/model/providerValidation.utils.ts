import { isBlank, isObject, Log, toNullable } from '@velaros-ai/velaros/core'
import type {
  AgentProviderRuntimeConfig,
  ChatProviderId,
} from '@velaros-ai/velaros/model/contracts'

import { getDesktopModelProviderPreset } from '@shared/DesktopModelCatalog'
import { rendererIpc } from '@/ipc'
import { createLocalStorageJsonStore } from '@/utils/localStorageStore'

type CachedProviderValidation = {
  status: 'valid' | 'invalid'
  message: Nullable<string>
  validatedAt: number
}
type PendingProviderValidation = Omit<CachedProviderValidation, 'status'> & { status: 'checking' }

const ProviderValidationCacheStorageKey = 'velaros.provider-validation-cache.v1'
const log = Log.tag('provider-validation-cache')
// 同一 renderer 写 localStorage 不会产生 storage 事件；用 revision 显式唤醒已挂载的模型选择器。
let providerValidationRevision = 0
const providerValidationListeners = new Set<() => void>()
const providerValidationSignatureRevisions = new Map<string, number>()
const pendingProviderValidations = new Map<string, PendingProviderValidation>()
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
    apiKey: runtimeConfig.apiKey.trim(),
    baseURL: normalizeBaseURL(runtimeConfig.baseURL.trim()),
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

function publishProviderValidationChange(signature: string): void {
  providerValidationRevision += 1
  providerValidationSignatureRevisions.set(signature, providerValidationRevision)
  for (const listener of providerValidationListeners) listener()
}

export function getProviderValidationSignatureRevision(signature: string): number {
  return providerValidationSignatureRevisions.get(signature) ?? 0
}

/** 检查中的状态仅在内存广播；代次同时阻止旧请求覆盖新校验结果。 */
export function beginProviderValidation(signature: string): number {
  pendingProviderValidations.set(signature, {
    status: 'checking',
    message: null,
    validatedAt: Date.now(),
  })
  publishProviderValidationChange(signature)
  return getProviderValidationSignatureRevision(signature)
}

export function getCachedProviderValidation(
  signature: string
): Nullable<CachedProviderValidation | PendingProviderValidation> {
  return (
    pendingProviderValidations.get(signature) ??
    toNullable(readProviderValidationCache()[signature])
  )
}

export function rememberProviderValidation(
  signature: string,
  status: CachedProviderValidation['status'],
  message: Nullable<string>
): void {
  const cache = readProviderValidationCache()
  pendingProviderValidations.delete(signature)
  cache[signature] = {
    status,
    message,
    validatedAt: Date.now(),
  }
  writeProviderValidationCache(cache)
  publishProviderValidationChange(signature)
}
