import { useCallback, useState } from 'react'

import { AppError, isBlank } from '@velaros-ai/core'
import type { AgentProviderRuntimeConfig, ChatProviderId } from '@velaros-ai/model/contracts'

import {
  getDesktopModelProviderPreset,
  resolveDesktopProviderModel,
} from '@shared/model/DesktopModelCatalog'
import { useStableGlobalMessageWithProvidedT } from '@/hooks/useStableMessaging'
import type { MessageKey } from '@/i18n'
import {
  getCachedProviderValidation,
  getProviderValidationSignature,
  rememberProviderValidation,
  validateProviderRuntimeConfig,
} from '@/utils/model/providerValidation.utils'

type Translate = (key: MessageKey, params?: Record<string, string | number>) => string

export interface ProviderValidationState {
  status: 'idle' | 'checking' | 'valid' | 'invalid'
  message: Nullable<string>
  signature: string
}

interface UseProviderValidationReturn {
  providerValidationStates: Partial<Record<ChatProviderId, ProviderValidationState>>
  getProviderValidationState: (provider: ChatProviderId) => ProviderValidationState | undefined
  applyProviderValidationState: (
    provider: ChatProviderId,
    apiKey: string,
    baseURL: string,
    nextState: Pick<ProviderValidationState, 'status' | 'message'>
  ) => void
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
  const [providerValidationStates, setProviderValidationStates] = useState<
    Partial<Record<ChatProviderId, ProviderValidationState>>
  >({})

  const getProviderValidationState = useCallback(
    (provider: ChatProviderId): ProviderValidationState | undefined =>
      providerValidationStates[provider],
    [providerValidationStates]
  )

  const applyProviderValidationState = useCallback(
    (
      provider: ChatProviderId,
      apiKey: string,
      baseURL: string,
      nextState: Pick<ProviderValidationState, 'status' | 'message'>
    ): void => {
      setProviderValidationStates((previous) => ({
        ...previous,
        [provider]: {
          ...nextState,
          signature: getProviderValidationSignature(provider, apiKey, baseURL),
        },
      }))
    },
    []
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
      ) {
        setProviderValidationStates((previous) => ({
          ...previous,
          [runtimeConfig.provider]: {
            status: 'idle',
            message: null,
            signature,
          },
        }))
        return
      }

      setProviderValidationStates((previous) => ({
        ...previous,
        [runtimeConfig.provider]: {
          status: 'checking',
          message: tLatest.current('settings.providerValidationChecking'),
          signature,
        },
      }))

      try {
        const result = await validateProviderRuntimeConfig(runtimeConfig)
        const nextStatus = result.ok ? 'valid' : 'invalid'
        const nextMessage = result.ok
          ? tLatest.current('settings.providerValidationValid')
          : result.message || tLatest.current('settings.providerValidationInvalid')

        rememberProviderValidation(signature, nextStatus, nextMessage)
        setProviderValidationStates((previous) => {
          if (previous[runtimeConfig.provider]?.signature !== signature) return previous

          return {
            ...previous,
            [runtimeConfig.provider]: {
              status: nextStatus,
              message: nextMessage,
              signature,
            },
          }
        })

        if (!result.ok) {
          globalMessageLatest.current.error({
            title: tLatest.current('settings.providerValidationInvalid'),
            description: nextMessage,
          })
        }
      } catch (validationError: any) {
        const message = AppError.getMessage(validationError)
        const nextMessage = isBlank(message)
          ? tLatest.current('settings.providerValidationInvalid')
          : message

        rememberProviderValidation(signature, 'invalid', nextMessage)
        setProviderValidationStates((previous) => {
          if (previous[runtimeConfig.provider]?.signature !== signature) return previous

          return {
            ...previous,
            [runtimeConfig.provider]: {
              status: 'invalid',
              message: nextMessage,
              signature,
            },
          }
        })

        globalMessageLatest.current.error({
          title: tLatest.current('settings.providerValidationInvalid'),
          description: nextMessage,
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
      const signature = getProviderValidationSignature(provider, apiKey, baseURL)

      const preset = getDesktopModelProviderPreset(provider, providerRuntimeConfigs)
      if (isBlank(apiKey) && !preset.apiKeyOptional) {
        applyProviderValidationState(provider, apiKey, baseURL, {
          status: 'idle',
          message: null,
        })
        return
      }

      if (options?.useCache ?? true) {
        const cachedValidation = getCachedProviderValidation(signature)
        if (cachedValidation) {
          applyProviderValidationState(provider, apiKey, baseURL, {
            status: cachedValidation.status,
            message:
              cachedValidation.message ??
              (cachedValidation.status === 'valid'
                ? t('settings.providerValidationValid')
                : t('settings.providerValidationInvalid')),
          })
          return
        }
      }

      applyProviderValidationState(provider, apiKey, baseURL, {
        status: 'idle',
        message: null,
      })

      if (options?.autoValidate) {
        void runProviderValidation({
          provider,
          enabled: true,
          apiKey,
          baseURL,
          defaultModel: resolveDesktopProviderModel(provider, undefined, providerRuntimeConfigs),
          providerScript: preset.providerScript,
        })
      }
    },
    [applyProviderValidationState, providerRuntimeConfigs, runProviderValidation, t]
  )

  return {
    providerValidationStates,
    getProviderValidationState,
    applyProviderValidationState,
    hydrateProviderValidationState,
    runProviderValidation,
  }
}
