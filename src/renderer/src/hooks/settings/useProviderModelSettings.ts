import { useCallback, useEffect } from 'react'
import {
  ChatProviderPresets,
  getChatProviderPreset,
  getVisibleProviderModels,
} from '@shared/constants/chat'
import type { AgentProviderRuntimeConfig, ChatConfig, ChatProviderId } from '@shared/types'
import { useProviderValidation, type ProviderValidationState } from './useProviderValidation'
import type { MessageKey } from '@/i18n'
import type { SelectOption } from './modelSettings.shared'

type Translate = (key: MessageKey, params?: Record<string, string | number>) => string

interface UseProviderModelSettingsOptions {
  config: ChatConfig
  isChatConfigReady: boolean
  providerRuntimeConfigs: AgentProviderRuntimeConfig[]
  updateConfig: (
    patch: Partial<ChatConfig>,
    options?: { persist?: 'debounced' | 'immediate' }
  ) => Promise<void>
  t: Translate
}

interface UseProviderModelSettingsReturn {
  providerOptions: Array<{ value: ChatProviderId; label: string; description: string }>
  apiKeyHint: string
  modelOptions: Array<SelectOption<string>>
  currentProviderValidationState: ProviderValidationState | undefined
  providerValidationActionLabel: string
  providerValidationActionDisabled: boolean
  applyProviderPreset: (provider: ChatProviderId) => void
  updateApiKey: (nextApiKey: string) => void
  handleApiKeyBlur: () => void
  handleProviderValidationAction: () => void
}

export function useProviderModelSettings({
  config,
  isChatConfigReady,
  providerRuntimeConfigs,
  updateConfig,
  t,
}: UseProviderModelSettingsOptions): UseProviderModelSettingsReturn {
  const providerPreset = getChatProviderPreset(config.provider)
  const {
    getProviderValidationState,
    applyProviderValidationState,
    hydrateProviderValidationState,
    runProviderValidation,
  } = useProviderValidation(t)
  const currentProviderValidationState = getProviderValidationState(config.provider)
  const shouldUsePassiveProviderValidation = !providerPreset.apiKeyOptional
  const effectiveApiKey = config.apiKey || providerPreset.defaultApiKey || ''

  const providerOptions = ChatProviderPresets.map((preset) => ({
    value: preset.id,
    label: preset.label,
    description: preset.description,
  }))

  useEffect(() => {
    if (!isChatConfigReady) {
      return
    }

    hydrateProviderValidationState(config.provider, effectiveApiKey, config.baseURL, {
      autoValidate: shouldUsePassiveProviderValidation,
      useCache: shouldUsePassiveProviderValidation,
    })
  }, [
    config.baseURL,
    config.provider,
    effectiveApiKey,
    hydrateProviderValidationState,
    isChatConfigReady,
    shouldUsePassiveProviderValidation,
  ])

  const applyProviderPreset = useCallback(
    (provider: ChatProviderId): void => {
      const previousPreset = getChatProviderPreset(config.provider)
      const nextPreset = getChatProviderPreset(provider)
      const nextRuntimeConfig = providerRuntimeConfigs.find((item) => item.provider === provider)
      const nextApiKey = nextRuntimeConfig?.apiKey || nextPreset.defaultApiKey || ''
      const shouldUsePassiveValidation = !nextPreset.apiKeyOptional
      const shouldReplaceBaseURL =
        config.baseURL.isBlank || config.baseURL === previousPreset.defaultBaseURL
      const shouldReplaceModel =
        config.model.isBlank || previousPreset.modelSuggestions.includes(config.model)

      void updateConfig({
        provider,
        apiKey: nextApiKey,
        baseURL: shouldReplaceBaseURL ? nextPreset.defaultBaseURL : config.baseURL,
        model: shouldReplaceModel
          ? (nextPreset.modelSuggestions.first ?? config.model)
          : config.model,
      })

      hydrateProviderValidationState(
        provider,
        nextApiKey,
        shouldReplaceBaseURL ? nextPreset.defaultBaseURL : config.baseURL,
        {
          autoValidate: shouldUsePassiveValidation,
          useCache: shouldUsePassiveValidation,
        }
      )
    },
    [
      config.baseURL,
      config.model,
      config.provider,
      hydrateProviderValidationState,
      providerRuntimeConfigs,
      updateConfig,
    ]
  )

  const apiKeyHint = providerPreset.defaultApiKey
    ? t('settings.apiKeyHintDefaultValue', { value: providerPreset.defaultApiKey })
    : providerPreset.apiKeyOptional
      ? t('settings.apiKeyHintOptional')
      : providerPreset.defaultApiKeyEnv
        ? t('settings.apiKeyHintFallback', { env: providerPreset.defaultApiKeyEnv })
        : t('settings.apiKeyHintDefault')

  const modelOptions = [
    ...new Set(
      getVisibleProviderModels(config.provider, providerPreset.modelSuggestions).filter(Boolean)
    ),
  ].map((model) => ({
    value: model,
    label: model,
  }))

  const providerValidationActionLabel =
    currentProviderValidationState?.status === 'checking'
      ? t('settings.providerValidationChecking')
      : currentProviderValidationState?.status === 'valid'
        ? t('settings.providerValidationReset')
        : t('settings.providerValidationAction')

  const providerValidationActionDisabled =
    currentProviderValidationState?.status === 'checking' ||
    (currentProviderValidationState?.status !== 'valid' &&
      effectiveApiKey.isBlank &&
      !providerPreset.apiKeyOptional)

  const validateCurrentProvider = useCallback((): void => {
    void runProviderValidation({
      provider: config.provider,
      enabled: true,
      apiKey: effectiveApiKey,
      baseURL: config.baseURL,
      defaultModel: config.model,
    })
  }, [config.baseURL, config.model, config.provider, effectiveApiKey, runProviderValidation])

  const updateApiKey = useCallback(
    (nextApiKey: string): void => {
      void updateConfig({ apiKey: nextApiKey })
      applyProviderValidationState(config.provider, nextApiKey, config.baseURL, {
        status: 'idle',
        message: null,
      })
    },
    [applyProviderValidationState, config.baseURL, config.provider, updateConfig]
  )

  const handleApiKeyBlur = useCallback((): void => {
    if (
      providerPreset.apiKeyOptional ||
      effectiveApiKey.isBlank ||
      currentProviderValidationState?.status === 'valid'
    ) {
      return
    }

    validateCurrentProvider()
  }, [
    currentProviderValidationState?.status,
    effectiveApiKey,
    providerPreset.apiKeyOptional,
    validateCurrentProvider,
  ])

  const handleProviderValidationAction = useCallback((): void => {
    if (currentProviderValidationState?.status === 'valid') {
      const resetApiKey = providerPreset.defaultApiKey || ''
      void updateConfig({ apiKey: resetApiKey })
      applyProviderValidationState(config.provider, resetApiKey, config.baseURL, {
        status: 'idle',
        message: null,
      })
      return
    }

    validateCurrentProvider()
  }, [
    applyProviderValidationState,
    config.baseURL,
    config.provider,
    currentProviderValidationState?.status,
    providerPreset.defaultApiKey,
    updateConfig,
    validateCurrentProvider,
  ])

  return {
    providerOptions,
    apiKeyHint,
    modelOptions,
    currentProviderValidationState,
    providerValidationActionLabel,
    providerValidationActionDisabled,
    applyProviderPreset,
    updateApiKey,
    handleApiKeyBlur,
    handleProviderValidationAction,
  }
}

export type { ProviderValidationState }
