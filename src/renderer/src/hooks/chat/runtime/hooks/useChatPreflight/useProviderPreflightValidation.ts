/**
 * Preflight slice — dependency tree:
 *
 *   useProviderPreflightValidation
 *   ├─ useI18n
 *   ├─ useSystemConfig          (provider runtime configs)
 *   ├─ useChatConfig
 *   └─ useChat                  (current session model)
 */

import { useCallback } from 'react'

import {
  getChatProviderPreset,
  getModelProviderManifest,
  getResolvedProviderModel,
} from '@shared/constants/chat'
import { useSystemConfig } from '@hooks/app/provider/AppConfigProvider'
import { useChatConfig } from '@hooks/chat'
import { useChat } from '@hooks/chat/runtime/hooks/useChat'
import type { ChatNoticeMeta } from '@utils/chat/chatStatus.utils'
import {
  getCachedProviderValidation,
  getProviderValidationSignature,
  rememberProviderValidation,
  validateProviderRuntimeConfig,
} from '@utils/model/providerValidation.utils'
import { useI18n } from '@/i18n'

export interface ProviderPreflightResult {
  notice?: ChatNoticeMeta
  focus: 'provider'
}

export function useProviderPreflightValidation(): {
  validateProviderPreflight: () => Promise<ProviderPreflightResult>
} {
  const { t } = useI18n()
  const { modelProvider } = useSystemConfig()
  const { providerRuntimeConfigs } = modelProvider
  const { config } = useChatConfig()
  const { currentSession } = useChat()

  const validateProviderPreflight = useCallback(async (): Promise<ProviderPreflightResult> => {
    const runtimeConfig = providerRuntimeConfigs.find((item) => item.provider === config.provider)
    const providerPreset = getChatProviderPreset(config.provider)
    const providerManifest = getModelProviderManifest(config.provider)
    const effectiveApiKey =
      config.apiKey || runtimeConfig?.apiKey || providerPreset.defaultApiKey || ''
    const effectiveBaseURL = config.baseURL || runtimeConfig?.baseURL || ''
    const effectiveModel = getResolvedProviderModel(
      config.provider,
      currentSession.selectedModel || config.model || runtimeConfig?.defaultModel || ''
    )
    const signature = getProviderValidationSignature(
      config.provider,
      effectiveApiKey,
      effectiveBaseURL
    )

    if (effectiveApiKey.isBlank && !providerPreset.apiKeyOptional) {
      return {
        focus: 'provider',
        notice: {
          tone: 'error',
          title: t('chat.preflightProviderTitle'),
          description: t('chat.preflightProviderMissingDescription'),
        },
      }
    }

    if (
      providerManifest.validationKind === 'custom-adapter-source' &&
      (runtimeConfig?.adapter?.source ?? '').isBlank
    ) {
      return {
        focus: 'provider',
        notice: {
          tone: 'error',
          title: t('chat.preflightProviderTitle'),
          description: t('settings.adapterFileMissingValidation'),
        },
      }
    }

    if (providerPreset.apiKeyOptional) {
      return { focus: 'provider' }
    }

    const cachedValidation = getCachedProviderValidation(signature)
    let providerAvailable = cachedValidation?.status === 'valid'
    let providerMessage = cachedValidation?.message

    if (!cachedValidation) {
      const result = await validateProviderRuntimeConfig(
        {
          provider: config.provider,
          enabled: true,
          apiKey: effectiveApiKey,
          baseURL: effectiveBaseURL,
          defaultModel: effectiveModel,
        },
        {
          customAdapterMissing: t('settings.adapterFileMissingValidation'),
        }
      )

      providerAvailable = result.ok
      providerMessage = result.ok
        ? t('settings.providerValidationValid')
        : result.message || t('settings.providerValidationInvalid')
      rememberProviderValidation(
        signature,
        result.ok ? 'valid' : 'invalid',
        (isPresent(providerMessage) ? providerMessage : null)
      )
    }

    return {
      focus: 'provider',
      notice: providerAvailable
        ? undefined
        : {
            tone: 'error',
            title: t('chat.preflightProviderTitle'),
            description: providerMessage || t('chat.preflightProviderInvalidDescription'),
          },
    }
  }, [
    config.apiKey,
    config.baseURL,
    config.model,
    config.provider,
    currentSession.selectedModel,
    providerRuntimeConfigs,
    t,
  ])

  return { validateProviderPreflight }
}
