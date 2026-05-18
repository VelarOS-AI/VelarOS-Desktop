import { useCallback, useEffect } from 'react'

import {
  ChatProviderPresets,
  getDefaultProviderRuntimeConfig,
  getModelProviderManifest,
  getResolvedProviderModel,
  getVisibleProviderModels,
} from '@shared/constants/chat'
import { CustomModelProviderIds } from '@shared/constants/modelCatalog'
import type { AgentProviderRuntimeConfig, ChatConfig, ChatProviderId } from '@shared/types'
import {
  type ProviderValidationState,
  useProviderValidation,
} from '@hooks/settings/model/useProviderValidation'
import { createModelSelectOption, type ModelSelectOption } from '@utils/model/modelOptions.utils'
import type { MessageKey } from '@/i18n'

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
  modelOptions: ModelSelectOption[]
  currentProviderValidationState?: ProviderValidationState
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
  const providerPreset = getModelProviderManifest(config.provider)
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
      const nextPreset = getModelProviderManifest(provider)
      const nextRuntimeConfig =
        providerRuntimeConfigs.find((item) => item.provider === provider) ??
        getDefaultProviderRuntimeConfig(provider)
      const nextApiKey = nextRuntimeConfig.apiKey || nextPreset.defaultApiKey || ''
      const nextBaseURL = nextRuntimeConfig.baseURL || nextPreset.defaultBaseURL
      const nextModel = getResolvedProviderModel(
        provider,
        nextRuntimeConfig.defaultModel || nextPreset.modelSuggestions.first || undefined
      )
      const shouldUsePassiveValidation = !nextPreset.apiKeyOptional

      void updateConfig({
        provider,
        apiKey: nextApiKey,
        baseURL: nextBaseURL,
        model: nextModel,
      })

      hydrateProviderValidationState(provider, nextApiKey, nextBaseURL, {
        autoValidate: shouldUsePassiveValidation,
        useCache: shouldUsePassiveValidation,
      })
    },
    [hydrateProviderValidationState, providerRuntimeConfigs, updateConfig]
  )

  const apiKeyHint = providerPreset.defaultApiKey
    ? t('settings.apiKeyHintDefaultValue', { value: providerPreset.defaultApiKey })
    : providerPreset.apiKeyOptional
      ? t('settings.apiKeyHintOptional')
      : providerPreset.defaultApiKeyEnv
        ? t('settings.apiKeyHintFallback', { env: providerPreset.defaultApiKeyEnv })
        : t('settings.apiKeyHintDefault')

  const modelValues = [
    ...new Set(
      [
        CustomModelProviderIds.includes(config.provider) ? config.model : '',
        ...getVisibleProviderModels(config.provider, providerPreset.modelSuggestions),
      ].filter((value) => !!value)
    ),
  ]
  const modelOptions = modelValues.map((model) =>
    createModelSelectOption(config.provider, model, t)
  )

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
    const runtimeConfig = providerRuntimeConfigs.find((item) => item.provider === config.provider)

    void runProviderValidation({
      provider: config.provider,
      enabled: true,
      apiKey: effectiveApiKey,
      baseURL: config.baseURL,
      defaultModel: config.model,
      adapter: (isPresent(runtimeConfig?.adapter) ? runtimeConfig?.adapter : null),
    })
  }, [
    config.baseURL,
    config.model,
    config.provider,
    effectiveApiKey,
    providerRuntimeConfigs,
    runProviderValidation,
  ])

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
