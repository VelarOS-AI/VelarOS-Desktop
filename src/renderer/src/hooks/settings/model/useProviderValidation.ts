/** 设置和聊天菜单订阅同一份供应商校验状态，过期响应不能覆盖新配置。 */
import { useCallback, useSyncExternalStore } from 'react'

import { AppError, isBlank } from '@velaros-ai/velaros/core'
import type {
  AgentProviderRuntimeConfig,
  ChatProviderId,
} from '@velaros-ai/velaros/model/contracts'

import {
  getDesktopModelProviderPreset,
  resolveDesktopProviderModel,
} from '@shared/DesktopModelCatalog'
import { useStableGlobalMessageWithProvidedT } from '@/hooks/useStableMessaging'
import { type MessageKey } from '@/i18n/messages/index'
import {
  beginProviderValidation,
  getCachedProviderValidation,
  getProviderValidationRevision,
  getProviderValidationSignature,
  getProviderValidationSignatureRevision,
  rememberProviderValidation,
  subscribeProviderValidation,
  validateProviderRuntimeConfig,
} from '@/utils/model/providerValidation.utils'

type Translate = (key: MessageKey, params?: Record<string, string | number>) => string

export interface ProviderValidationState {
  status: 'idle' | 'checking' | 'valid' | 'invalid'
  message: Nullable<string>
  signature: string
}

interface UseProviderValidationReturn {
  getProviderValidationState: (
    provider: ChatProviderId,
    apiKey: string,
    baseURL: string
  ) => ProviderValidationState
  hydrateProviderValidationState: (
    provider: ChatProviderId,
    apiKey: string,
    baseURL: string,
    options?: { autoValidate?: boolean; useCache?: boolean }
  ) => void
  runProviderValidation: (runtimeConfig: AgentProviderRuntimeConfig) => Promise<void>
}

export function useProviderValidation(
  t: Translate,
  providerRuntimeConfigs: AgentProviderRuntimeConfig[] = []
): UseProviderValidationReturn {
  const { messageLatest: globalMessageLatest, tLatest } = useStableGlobalMessageWithProvidedT(t)
  useSyncExternalStore(
    subscribeProviderValidation,
    getProviderValidationRevision,
    getProviderValidationRevision
  )

  const runProviderValidation = useCallback(
    async (runtimeConfig: AgentProviderRuntimeConfig): Promise<void> => {
      const signature = getProviderValidationSignature(
        runtimeConfig.provider,
        runtimeConfig.apiKey,
        runtimeConfig.baseURL
      )
      if (
        isBlank(runtimeConfig.apiKey) &&
        !getDesktopModelProviderPreset(runtimeConfig.provider, [runtimeConfig]).apiKeyOptional
      )
        return
      const generation = beginProviderValidation(signature)
      try {
        const result = await validateProviderRuntimeConfig(runtimeConfig)
        if (getProviderValidationSignatureRevision(signature) !== generation) return
        const message = result.ok
          ? tLatest.current('settings.providerValidationValid')
          : result.message || tLatest.current('settings.providerValidationInvalid')
        rememberProviderValidation(signature, result.ok ? 'valid' : 'invalid', message)
        if (!result.ok)
          globalMessageLatest.current.error({
            title: tLatest.current('settings.providerValidationInvalid'),
            description: message,
          })
      } catch (error) {
        if (getProviderValidationSignatureRevision(signature) !== generation) return
        const message =
          AppError.getMessage(error) || tLatest.current('settings.providerValidationInvalid')
        rememberProviderValidation(signature, 'invalid', message)
        globalMessageLatest.current.error({
          title: tLatest.current('settings.providerValidationInvalid'),
          description: message,
        })
      }
    },
    [globalMessageLatest, tLatest]
  )

  const hydrateProviderValidationState = useCallback(
    (
      provider: ChatProviderId,
      apiKey: string,
      baseURL: string,
      options?: { autoValidate?: boolean; useCache?: boolean }
    ): void => {
      const preset = getDesktopModelProviderPreset(provider, providerRuntimeConfigs)
      if (isBlank(apiKey) && !preset.apiKeyOptional) return
      const signature = getProviderValidationSignature(provider, apiKey, baseURL)
      if ((options?.useCache ?? true) && getCachedProviderValidation(signature)) return
      if (options?.autoValidate)
        void runProviderValidation({
          provider,
          enabled: true,
          apiKey,
          baseURL,
          defaultModel: resolveDesktopProviderModel(provider, undefined, providerRuntimeConfigs),
          providerScript: preset.providerScript,
        })
    },
    [providerRuntimeConfigs, runProviderValidation]
  )

  const getProviderValidationState = (
    provider: ChatProviderId,
    apiKey: string,
    baseURL: string
  ): ProviderValidationState => {
    const signature = getProviderValidationSignature(provider, apiKey, baseURL)
    const preset = getDesktopModelProviderPreset(provider, providerRuntimeConfigs)
    const cached =
      isBlank(apiKey) && !preset.apiKeyOptional ? null : getCachedProviderValidation(signature)
    return {
      signature,
      status: cached?.status ?? 'idle',
      message: cached
        ? cached.message ||
          t(
            cached.status === 'checking'
              ? 'settings.providerValidationChecking'
              : cached.status === 'valid'
                ? 'settings.providerValidationValid'
                : 'settings.providerValidationInvalid'
          )
        : null,
    }
  }
  return { getProviderValidationState, hydrateProviderValidationState, runProviderValidation }
}
