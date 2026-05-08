import { useCallback, useEffect, useState } from 'react'
import { getChatProviderPreset, getResolvedProviderModel } from '@shared/constants/chat'
import { useSystemConfig } from '@/hooks/app/provider/AppConfigProvider'
import type { ChatRunStatus } from '@/hooks/chat/runtime/models/chatTypes'
import type { ChatNoticeMeta } from '@/utils/chat/chatStatus.utils'
import { useChatConfig } from '@/hooks/chat'
import { useChat } from '@/hooks/chat/runtime/hooks/useChat'
import { useI18n } from '@/i18n'
import {
  getCachedProviderValidation,
  getProviderValidationSignature,
  rememberProviderValidation,
  validateProviderRuntimeConfig,
} from '@/utils/model/providerValidation.utils'

interface UseChatPreflightReturn {
  preflightNotice?: ChatNoticeMeta
  preflightFocus: 'provider'
  preflightNoticeKey: number
  clearPreflightNotice: () => void
  validateBeforeSend: () => Promise<boolean>
}

export function useChatPreflight(runtimeStatus: ChatRunStatus): UseChatPreflightReturn {
  const { t } = useI18n()
  const { providerRuntimeConfigs } = useSystemConfig()
  const { config } = useChatConfig()
  const { currentSession } = useChat()
  const [preflightNotice, setPreflightNotice] = useState<ChatNoticeMeta>()
  const [preflightFocus, setPreflightFocus] = useState<'provider'>('provider')
  const [preflightNoticeKey, setPreflightNoticeKey] = useState(0)

  const clearPreflightNotice = useCallback((): void => {
    setPreflightNotice(undefined)
  }, [])

  const validateProviderPreflight = useCallback(async (): Promise<{
    notice?: ChatNoticeMeta
    focus: 'provider'
  }> => {
    const runtimeConfig = providerRuntimeConfigs.find((item) => item.provider === config.provider)
    const providerPreset = getChatProviderPreset(config.provider)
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

    if (providerPreset.apiKeyOptional) {
      return { focus: 'provider' }
    }

    const cachedValidation = getCachedProviderValidation(signature)
    let providerAvailable = cachedValidation?.status === 'valid'
    let providerMessage = cachedValidation?.message

    if (!cachedValidation) {
      const result = await validateProviderRuntimeConfig({
        provider: config.provider,
        enabled: true,
        apiKey: effectiveApiKey,
        baseURL: effectiveBaseURL,
        defaultModel: effectiveModel,
      })

      providerAvailable = result.ok
      providerMessage = result.ok
        ? t('settings.providerValidationValid')
        : result.message || t('settings.providerValidationInvalid')
      rememberProviderValidation(
        signature,
        result.ok ? 'valid' : 'invalid',
        providerMessage ?? null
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

  const validateBeforeSend = useCallback(async (): Promise<boolean> => {
    if (runtimeStatus === 'awaiting-input' || runtimeStatus === 'awaiting-confirmation') {
      return true
    }

    const result = await validateProviderPreflight()

    if (!result.notice) {
      return true
    }

    setPreflightNotice(result.notice)
    setPreflightFocus(result.focus)
    setPreflightNoticeKey((value) => value + 1)
    return false
  }, [runtimeStatus, validateProviderPreflight])

  useEffect(() => {
    clearPreflightNotice()
  }, [
    clearPreflightNotice,
    config.apiKey,
    config.baseURL,
    config.model,
    config.provider,
    currentSession.selectedModel,
  ])

  return {
    preflightNotice,
    preflightFocus,
    preflightNoticeKey,
    clearPreflightNotice,
    validateBeforeSend,
  }
}
