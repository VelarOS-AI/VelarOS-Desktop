/**
 * 预检切片：读取本地化、系统配置、聊天配置和当前会话模型，
 * 检查供应方密钥与运行时可达性。
 */

import { useCallback } from 'react'

import {
  getModelProviderManifest,
  getResolvedProviderModel,
} from '@velaros/core/constants/chat'
import { resolveMemoryEmbeddingPreflight } from '@velaros/core/utils/MemoryEmbeddingPreflight'

import { useSystemConfig } from '@hooks/app/provider/AppConfigProvider'
import { useChatConfig } from '@hooks/chat/config/useChatConfig'
import { useChat } from '@hooks/chat/runtime/hooks/useChat'
import type { ChatNoticeMeta } from '@utils/chat/chatStatus.utils'
import {
  getCachedProviderValidation,
  getProviderValidationSignature,
  rememberProviderValidation,
  validateProviderRuntimeConfig,
} from '@utils/model/providerValidation.utils'
import { type MessageKey, useI18n } from '@/i18n'

export interface ProviderPreflightResult {
  notice?: ChatNoticeMeta
  focus: 'provider'
}

const EmbeddingPreflightDescriptionKeys = {
  'auto-provider': 'chat.preflightEmbeddingAutoProviderDescription',
  'missing-model': 'chat.preflightEmbeddingMissingModelDescription',
  'unconfigured-provider': 'chat.preflightEmbeddingUnconfiguredProviderDescription',
  'unsupported-provider': 'chat.preflightEmbeddingUnsupportedProviderDescription',
} as const satisfies Record<string, MessageKey>

export function useProviderPreflightValidation(): {
  validateProviderPreflight: () => Promise<ProviderPreflightResult>
} {
  const { t } = useI18n()
  const { advancedRuntime, modelProvider } = useSystemConfig()
  const { memoryEmbedding, providerRuntimeConfigs } = modelProvider
  const { config } = useChatConfig()
  const { currentSession } = useChat()

  const validateProviderPreflight = useCallback(async (): Promise<ProviderPreflightResult> => {
    const effectiveProvider = currentSession.selectedProvider ?? config.provider
    const isCurrentChatProvider = effectiveProvider === config.provider
    const runtimeConfig = providerRuntimeConfigs.find((item) => item.provider === effectiveProvider)
    const providerPreset = getModelProviderManifest(effectiveProvider)
    const providerManifest = getModelProviderManifest(effectiveProvider)
    const effectiveApiKey =
      (isCurrentChatProvider ? config.apiKey : '') ||
      runtimeConfig?.apiKey ||
      providerPreset.defaultApiKey ||
      ''
    const effectiveBaseURL =
      (isCurrentChatProvider ? config.baseURL : '') || runtimeConfig?.baseURL || ''
    const effectiveModel = getResolvedProviderModel(
      effectiveProvider,
      currentSession.selectedModel ||
        (isCurrentChatProvider ? config.model : '') ||
        runtimeConfig?.defaultModel ||
        ''
    )
    const signature = getProviderValidationSignature(
      effectiveProvider,
      effectiveApiKey,
      effectiveBaseURL,
      runtimeConfig?.adapter
    )

    if (effectiveApiKey.isBlank && !providerPreset.apiKeyOptional) return {
        focus: 'provider',
        notice: {
          tone: 'error',
          title: t('chat.preflightProviderTitle'),
          description: t('chat.preflightProviderMissingDescription'),
        },
      }

    if (
      providerManifest.validationKind === 'custom-adapter-source' &&
      (runtimeConfig?.adapter?.source ?? '').isBlank
    ) return {
        focus: 'provider',
        notice: {
          tone: 'error',
          title: t('chat.preflightProviderTitle'),
          description: t('settings.adapterFileMissingValidation'),
        },
      }

    if (
      providerPreset.apiKeyOptional &&
      providerManifest.validationKind !== 'custom-adapter-source'
    ) return { focus: 'provider' }

    const cachedValidation = getCachedProviderValidation(signature)
    let providerAvailable = cachedValidation?.status === 'valid'
    let providerMessage = cachedValidation?.message

    if (!cachedValidation) {
      const result = await validateProviderRuntimeConfig(
        {
          provider: effectiveProvider,
          enabled: true,
          apiKey: effectiveApiKey,
          baseURL: effectiveBaseURL,
          defaultModel: effectiveModel,
          adapter: runtimeConfig?.adapter,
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
        (toNullable(providerMessage))
      )
    }

    const providerPreflight: ProviderPreflightResult = {
      focus: 'provider',
      notice: optionalWhenLazy(!providerAvailable, () => ({
            tone: 'error',
            title: t('chat.preflightProviderTitle'),
            description: providerMessage || t('chat.preflightProviderInvalidDescription'),
          })),
    }
    if (providerPreflight.notice) return providerPreflight

    const embeddingPreflight = resolveMemoryEmbeddingPreflight({
      autoMemoryEnabled: advancedRuntime.config.autoMemoryEnabled,
      chatProvider: config.provider,
      memoryEmbedding,
      providerRuntimeConfigs,
      sessionProvider: currentSession.selectedProvider,
    })
    if (!embeddingPreflight.ok)
      return {
        focus: 'provider',
        notice: {
          tone: 'error',
          title: t('chat.preflightEmbeddingTitle'),
          description: t(EmbeddingPreflightDescriptionKeys[embeddingPreflight.reason]),
        },
      }

    return { focus: 'provider' }
  }, [
    advancedRuntime.config.autoMemoryEnabled,
    config.apiKey,
    config.baseURL,
    config.model,
    config.provider,
    currentSession.selectedModel,
    currentSession.selectedProvider,
    memoryEmbedding,
    providerRuntimeConfigs,
    t,
  ])

  return { validateProviderPreflight }
}
