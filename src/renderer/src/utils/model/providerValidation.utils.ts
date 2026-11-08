import { isBlank, toNullable } from '@velaros-ai/velaros/core'
import type {
  AgentProviderRuntimeConfig,
  ChatProviderId,
} from '@velaros-ai/velaros/model/contracts'

import { getDesktopModelProviderPreset } from '@shared/DesktopModelCatalog'
import { rendererIpc } from '@/ipc'

type ProviderValidation = {
  status: 'checking' | 'valid' | 'invalid'
  message: Nullable<string>
  revision: number
}

// 校验仅属于当前窗口；完整凭据只作内存身份，不写入 Chromium 存储。
let providerValidationRevision = 0
const providerValidationListeners = new Set<() => void>()
const providerValidations = new Map<string, ProviderValidation>()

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

export function getProviderValidationRevision(): number {
  return providerValidationRevision
}

export function subscribeProviderValidation(listener: () => void): () => void {
  providerValidationListeners.add(listener)
  return () => providerValidationListeners.delete(listener)
}

export function getProviderValidationSignatureRevision(signature: string): number {
  return providerValidations.get(signature)?.revision ?? 0
}

/** 检查中的状态仅在内存广播；代次同时阻止旧请求覆盖新校验结果。 */
export function beginProviderValidation(signature: string): number {
  return rememberProviderValidation(signature, 'checking', null)
}

export function getCachedProviderValidation(
  signature: string
): Nullable<Readonly<ProviderValidation>> {
  return toNullable(providerValidations.get(signature))
}

export function rememberProviderValidation(
  signature: string,
  status: ProviderValidation['status'],
  message: Nullable<string>
): number {
  const revision = ++providerValidationRevision
  providerValidations.set(signature, {
    status,
    message,
    revision,
  })
  for (const listener of providerValidationListeners) listener()
  return revision
}
