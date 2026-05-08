import { useCallback, useState } from 'react'
import { getChatProviderPreset, getResolvedProviderModel } from '@shared/constants/chat'
import type { AgentProviderRuntimeConfig, ChatProviderId } from '@shared/types'
import { useGlobalMessage } from '@/contexts/GlobalMessageContext'
import {
  getCachedProviderValidation,
  getProviderValidationSignature,
  rememberProviderValidation,
  validateProviderRuntimeConfig,
} from '@/utils/model/providerValidation.utils'
import type { MessageKey } from '@/i18n'

type Translate = (key: MessageKey, params?: Record<string, string | number>) => string

export interface ProviderValidationState {
  status: 'idle' | 'checking' | 'valid' | 'invalid'
  message: string | null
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

export function useProviderValidation(t: Translate): UseProviderValidationReturn {
  const globalMessage = useGlobalMessage()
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
        runtimeConfig.apiKey.isBlank &&
        !getChatProviderPreset(runtimeConfig.provider).apiKeyOptional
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
          message: t('settings.providerValidationChecking'),
          signature,
        },
      }))

      try {
        const result = await validateProviderRuntimeConfig(runtimeConfig)
        const nextStatus = result.ok ? 'valid' : 'invalid'
        const nextMessage = result.ok
          ? t('settings.providerValidationValid')
          : result.message || t('settings.providerValidationInvalid')

        rememberProviderValidation(signature, nextStatus, nextMessage)
        setProviderValidationStates((previous) => ({
          ...previous,
          [runtimeConfig.provider]: {
            status: nextStatus,
            message: nextMessage,
            signature,
          },
        }))

        if (!result.ok) {
          globalMessage.error({
            title: t('settings.providerValidationInvalid'),
            description: nextMessage,
          })
        }
      } catch (validationError: unknown) {
        const message =
          validationError instanceof Error ? validationError.message : String(validationError)
        const nextMessage = message.isBlank ? t('settings.providerValidationInvalid') : message

        rememberProviderValidation(signature, 'invalid', nextMessage)
        setProviderValidationStates((previous) => ({
          ...previous,
          [runtimeConfig.provider]: {
            status: 'invalid',
            message: nextMessage,
            signature,
          },
        }))

        globalMessage.error({
          title: t('settings.providerValidationInvalid'),
          description: nextMessage,
        })
      }
    },
    [globalMessage, t]
  )

  const hydrateProviderValidationState = useCallback(
    (
      provider: ChatProviderId,
      apiKey: string,
      baseURL: string,
      options?: { autoValidate?: boolean; useCache?: boolean }
    ): void => {
      const signature = getProviderValidationSignature(provider, apiKey, baseURL)

      if (apiKey.isBlank && !getChatProviderPreset(provider).apiKeyOptional) {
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
          defaultModel: getResolvedProviderModel(provider, undefined),
        })
      }
    },
    [applyProviderValidationState, runProviderValidation, t]
  )

  return {
    providerValidationStates,
    getProviderValidationState,
    applyProviderValidationState,
    hydrateProviderValidationState,
    runProviderValidation,
  }
}
