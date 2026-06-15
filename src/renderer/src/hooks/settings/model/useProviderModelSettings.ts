import { useCallback, useEffect, useMemo, useState } from 'react'

import {
  type ChatProviderPreset,
  ChatProviderPresets,
  getDefaultProviderRuntimeConfig,
  getModelProviderManifest,
  getResolvedProviderModel,
} from '@velaros/core/constants/chat'
import type { Result } from '@velaros/core/result'
import type { AgentProviderRuntimeConfig, ChatProviderId } from '@velaros/core/types'

import {
  type ProviderValidationState,
  useProviderValidation,
} from '@hooks/settings/model/useProviderValidation'
import type { MessageKey } from '@/i18n'

type Translate = (key: MessageKey, params?: Record<string, string | number>) => string

interface UseProviderModelSettingsOptions {
  initialProvider: ChatProviderId
  providerRuntimeConfigs: AgentProviderRuntimeConfig[]
  setProviderRuntimeConfig: (
    provider: AgentProviderRuntimeConfig['provider'],
    patch: Partial<AgentProviderRuntimeConfig>
  ) => Promise<Result<void>>
  includeDebugProviders?: boolean
  t: Translate
}

export interface UseProviderModelSettingsReturn {
  selectedProvider: ChatProviderId
  providerOptions: Array<{ value: ChatProviderId; label: string; description: string }>
  apiKeyHint: string
  apiKeyValue: string
  baseURLValue: string
  currentProviderValidationState?: ProviderValidationState
  providerValidationActionLabel: string
  providerValidationActionDisabled: boolean
  applyProviderPreset: (provider: ChatProviderId) => void
  updateApiKey: (nextApiKey: string) => void
  updateBaseURL: (nextBaseURL: string) => void
  handleApiKeyBlur: () => void
  handleProviderValidationAction: () => void
}

export interface ProviderPresetChatConfigPatch {
  provider: ChatProviderId
  apiKey: string
  baseURL: string
  model: string
}

function resolveRuntimeConfig(
  provider: ChatProviderId,
  providerRuntimeConfigs: AgentProviderRuntimeConfig[]
): AgentProviderRuntimeConfig {
  return (
    providerRuntimeConfigs.find((item) => item.provider === provider) ??
    getDefaultProviderRuntimeConfig(provider)
  )
}

function resolveRuntimeDefaultModel(
  provider: ChatProviderId,
  runtimeConfig: AgentProviderRuntimeConfig
): string {
  return getResolvedProviderModel(provider, runtimeConfig.defaultModel || undefined)
}

export function buildProviderPresetChatConfigPatch(
  provider: ChatProviderId,
  providerRuntimeConfigs: AgentProviderRuntimeConfig[]
): ProviderPresetChatConfigPatch {
  const providerPreset = getModelProviderManifest(provider)
  const runtimeConfig = resolveRuntimeConfig(provider, providerRuntimeConfigs)

  return {
    provider,
    apiKey: runtimeConfig.apiKey || providerPreset.defaultApiKey || '',
    baseURL: runtimeConfig.baseURL || providerPreset.defaultBaseURL,
    model: resolveRuntimeDefaultModel(provider, runtimeConfig),
  }
}

export function buildProviderSettingsOptions({
  presets,
  selectedProvider,
  includeDebugProviders,
}: {
  presets: readonly ChatProviderPreset[]
  selectedProvider: ChatProviderId
  includeDebugProviders: boolean
}): Array<{ value: ChatProviderId; label: string; description: string }> {
  const visiblePresets = presets.filter(
    (preset) => !preset.debugOnly || includeDebugProviders || preset.id === selectedProvider
  )
  const orderedPresets = [
    ...visiblePresets.filter((preset) => !preset.debugOnly),
    ...visiblePresets.filter((preset) => preset.debugOnly),
  ]

  return orderedPresets.map((preset) => ({
    value: preset.id,
    label: preset.label,
    description: preset.description,
  }))
}

export function useProviderModelSettings({
  initialProvider,
  providerRuntimeConfigs,
  setProviderRuntimeConfig,
  includeDebugProviders = false,
  t,
}: UseProviderModelSettingsOptions): UseProviderModelSettingsReturn {
  const [selectedProvider, setSelectedProvider] = useState<ChatProviderId>(initialProvider)
  const providerPreset = getModelProviderManifest(selectedProvider)
  const runtimeConfig = useMemo(
    () => resolveRuntimeConfig(selectedProvider, providerRuntimeConfigs),
    [providerRuntimeConfigs, selectedProvider]
  )
  const {
    getProviderValidationState,
    applyProviderValidationState,
    hydrateProviderValidationState,
    runProviderValidation,
  } = useProviderValidation(t)
  const currentProviderValidationState = getProviderValidationState(selectedProvider)
  const shouldUsePassiveProviderValidation = !providerPreset.apiKeyOptional
  const apiKeyValue = runtimeConfig.apiKey || providerPreset.defaultApiKey || ''
  const baseURLValue = runtimeConfig.baseURL || providerPreset.defaultBaseURL
  const defaultModel = resolveRuntimeDefaultModel(selectedProvider, runtimeConfig)

  const providerOptions = buildProviderSettingsOptions({
    presets: ChatProviderPresets,
    selectedProvider,
    includeDebugProviders,
  })

  useEffect(() => {
    setSelectedProvider(initialProvider)
  }, [initialProvider])

  useEffect(() => {
    hydrateProviderValidationState(selectedProvider, apiKeyValue, baseURLValue, {
      autoValidate: shouldUsePassiveProviderValidation,
      useCache: shouldUsePassiveProviderValidation,
    })
  }, [
    apiKeyValue,
    baseURLValue,
    hydrateProviderValidationState,
    selectedProvider,
    shouldUsePassiveProviderValidation,
  ])

  const applyProviderPreset = useCallback(
    (provider: ChatProviderId): void => {
      const nextPreset = getModelProviderManifest(provider)
      const nextRuntimeConfig = resolveRuntimeConfig(provider, providerRuntimeConfigs)
      const nextApiKey = nextRuntimeConfig.apiKey || nextPreset.defaultApiKey || ''
      const nextBaseURL = nextRuntimeConfig.baseURL || nextPreset.defaultBaseURL
      const shouldUsePassiveValidation = !nextPreset.apiKeyOptional

      setSelectedProvider(provider)
      hydrateProviderValidationState(provider, nextApiKey, nextBaseURL, {
        autoValidate: shouldUsePassiveValidation,
        useCache: shouldUsePassiveValidation,
      })
    },
    [hydrateProviderValidationState, providerRuntimeConfigs]
  )

  const persistCurrentRuntimeConfig = useCallback(
    (patch: Partial<AgentProviderRuntimeConfig>): void => {
      void setProviderRuntimeConfig(selectedProvider, {
        enabled: true,
        defaultModel,
        baseURL: baseURLValue,
        ...patch,
      })
    },
    [baseURLValue, defaultModel, selectedProvider, setProviderRuntimeConfig]
  )

  const apiKeyHint = providerPreset.defaultApiKey
    ? t('settings.apiKeyHintDefaultValue', { value: providerPreset.defaultApiKey })
    : providerPreset.apiKeyOptional
      ? t('settings.apiKeyHintOptional')
      : providerPreset.defaultApiKeyEnv
        ? t('settings.apiKeyHintFallback', { env: providerPreset.defaultApiKeyEnv })
        : t('settings.apiKeyHintDefault')

  const providerValidationActionLabel =
    currentProviderValidationState?.status === 'checking'
      ? t('settings.providerValidationChecking')
      : currentProviderValidationState?.status === 'valid'
        ? t('settings.providerValidationReset')
        : t('settings.providerValidationAction')

  const providerValidationActionDisabled =
    currentProviderValidationState?.status === 'checking' ||
    (currentProviderValidationState?.status !== 'valid' &&
      apiKeyValue.isBlank &&
      !providerPreset.apiKeyOptional)

  const validateCurrentProvider = useCallback((): void => {
    void runProviderValidation({
      ...runtimeConfig,
      provider: selectedProvider,
      enabled: true,
      apiKey: apiKeyValue,
      baseURL: baseURLValue,
      defaultModel,
    })
  }, [
    apiKeyValue,
    baseURLValue,
    defaultModel,
    runProviderValidation,
    runtimeConfig,
    selectedProvider,
  ])

  const updateApiKey = useCallback(
    (nextApiKey: string): void => {
      persistCurrentRuntimeConfig({ apiKey: nextApiKey })
      applyProviderValidationState(selectedProvider, nextApiKey, baseURLValue, {
        status: 'idle',
        message: null,
      })
    },
    [applyProviderValidationState, baseURLValue, persistCurrentRuntimeConfig, selectedProvider]
  )

  const updateBaseURL = useCallback(
    (nextBaseURL: string): void => {
      persistCurrentRuntimeConfig({ baseURL: nextBaseURL })
      applyProviderValidationState(selectedProvider, apiKeyValue, nextBaseURL, {
        status: 'idle',
        message: null,
      })
    },
    [apiKeyValue, applyProviderValidationState, persistCurrentRuntimeConfig, selectedProvider]
  )

  const handleApiKeyBlur = useCallback((): void => {
    if (
      providerPreset.apiKeyOptional ||
      apiKeyValue.isBlank ||
      currentProviderValidationState?.status === 'valid'
    )
      return

    validateCurrentProvider()
  }, [
    apiKeyValue,
    currentProviderValidationState?.status,
    providerPreset.apiKeyOptional,
    validateCurrentProvider,
  ])

  const handleProviderValidationAction = useCallback((): void => {
    if (currentProviderValidationState?.status === 'valid') {
      const resetApiKey = providerPreset.defaultApiKey || ''

      persistCurrentRuntimeConfig({ apiKey: resetApiKey })
      applyProviderValidationState(selectedProvider, resetApiKey, baseURLValue, {
        status: 'idle',
        message: null,
      })
      return
    }

    validateCurrentProvider()
  }, [
    applyProviderValidationState,
    baseURLValue,
    currentProviderValidationState?.status,
    persistCurrentRuntimeConfig,
    providerPreset.defaultApiKey,
    selectedProvider,
    validateCurrentProvider,
  ])

  return {
    selectedProvider,
    providerOptions,
    apiKeyHint,
    apiKeyValue,
    baseURLValue,
    currentProviderValidationState,
    providerValidationActionLabel,
    providerValidationActionDisabled,
    applyProviderPreset,
    updateApiKey,
    updateBaseURL,
    handleApiKeyBlur,
    handleProviderValidationAction,
  }
}

export type { ProviderValidationState }
