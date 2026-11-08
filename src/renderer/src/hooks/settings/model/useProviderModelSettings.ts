import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ChatConfig, CloudManagedModelConfig } from '@velaros/ipc'

import type { SelectOption } from '@velaros-ai/ui/primitives/forms/Select'
import { isBlank, isPresent } from '@velaros-ai/velaros/core'
import type { Result } from '@velaros-ai/velaros/core/result'
import type {
  AgentProviderRuntimeConfig,
  ChatProviderId,
  ModelProviderPreset,
} from '@velaros-ai/velaros/model/contracts'

import {
  getDesktopModelProviderPreset,
  listDesktopModelProviderPresets,
  resolveDesktopProviderModel,
  resolveDesktopProviderRuntimeConfig,
} from '@shared/DesktopModelCatalog'
import {
  type ProviderValidationState,
  useProviderValidation,
} from '@/hooks/settings/model/useProviderValidation'
import { useStableGlobalMessageWithProvidedT } from '@/hooks/useStableMessaging'
import { type MessageKey } from '@/i18n/messages/index'
import { isManagedModelServiceAuthorized } from '@/runtime/account/cloudAccountModel'
import { isProviderAvailableForModelSelection } from '@/utils/model/modelOptions.utils'
import { getProviderValidationSignature } from '@/utils/model/providerValidation.utils'

type Translate = (key: MessageKey, params?: Record<string, string | number>) => string

interface UseProviderModelSettingsOptions {
  initialProvider: Nullable<ChatProviderId>
  providerRuntimeConfigs: AgentProviderRuntimeConfig[]
  setProviderRuntimeConfig: (
    provider: AgentProviderRuntimeConfig['provider'],
    patch: Partial<AgentProviderRuntimeConfig>
  ) => Promise<Result<void>>
  includeDebugProviders?: boolean
  managedModels?: readonly CloudManagedModelConfig[]
  t: Translate
}

interface UseProviderModelSettingsReturn {
  provider: {
    selected: Nullable<ChatProviderId>
    options: Array<SelectOption<ChatProviderId>>
    applyPreset: (provider: ChatProviderId) => ChatConfig
  }
  apiKey: {
    value: string
    hint: string
    update: (nextApiKey: string) => void
    handleBlur: () => void
  }
  baseURL: {
    value: string
    update: (nextBaseURL: string) => void
  }
  validation: {
    currentState?: ProviderValidationState
    actionLabel: string
    actionDisabled: boolean
    handleAction: () => void
  }
}

type ProviderInputDrafts = Partial<Record<ChatProviderId, string>>

function releaseConfirmedProviderDrafts(
  drafts: ProviderInputDrafts,
  configs: AgentProviderRuntimeConfig[],
  field: 'apiKey' | 'baseURL'
): ProviderInputDrafts {
  let next = drafts
  for (const [provider, value] of Object.entries(drafts)) {
    if (configs.find((config) => config.provider === provider)?.[field] !== value) continue
    if (next === drafts) next = { ...drafts }
    delete next[provider as ChatProviderId]
  }
  return next
}

function resolveProviderInputValue(
  provider: ChatProviderId,
  drafts: ProviderInputDrafts,
  persistedValue: string,
  fallbackValue: string
): string {
  if (Object.hasOwn(drafts, provider)) return drafts[provider] ?? ''
  return persistedValue || fallbackValue
}

export function resolveProviderApiKeyInputValue(
  provider: ChatProviderId,
  drafts: ProviderInputDrafts,
  runtimeConfig: Pick<AgentProviderRuntimeConfig, 'apiKey'>,
  preset: Pick<ModelProviderPreset, 'defaultApiKey'>
): string {
  return resolveProviderInputValue(
    provider,
    drafts,
    runtimeConfig.apiKey,
    preset.defaultApiKey || ''
  )
}

export function resolveProviderBaseURLInputValue(
  provider: ChatProviderId,
  drafts: ProviderInputDrafts,
  runtimeConfig: Pick<AgentProviderRuntimeConfig, 'baseURL'>,
  preset: Pick<ModelProviderPreset, 'defaultBaseURL'>
): string {
  return resolveProviderInputValue(provider, drafts, runtimeConfig.baseURL, preset.defaultBaseURL)
}

function resolveRuntimeDefaultModel(
  provider: ChatProviderId,
  runtimeConfig: AgentProviderRuntimeConfig,
  providerRuntimeConfigs: AgentProviderRuntimeConfig[]
): string {
  return resolveDesktopProviderModel(
    provider,
    runtimeConfig.defaultModel || undefined,
    providerRuntimeConfigs
  )
}

export function buildProviderSettingsOptions({
  presets,
  selectedProvider,
  providerRuntimeConfigs,
  includeDebugProviders,
  managedModels = [],
  t,
}: {
  presets: readonly ModelProviderPreset[]
  selectedProvider: Nullable<ChatProviderId>
  providerRuntimeConfigs: AgentProviderRuntimeConfig[]
  includeDebugProviders: boolean
  managedModels?: readonly CloudManagedModelConfig[]
  t: Translate
}): Array<SelectOption<ChatProviderId>> {
  const authorizedManagedModels = managedModels.filter(isManagedModelServiceAuthorized)
  const visiblePresets = presets.filter(
    (preset) =>
      isProviderAvailableForModelSelection(preset.id, providerRuntimeConfigs) &&
      (!preset.debugOnly || includeDebugProviders || preset.id === selectedProvider) &&
      (!preset.managedByCloud ||
        authorizedManagedModels.some((model) => model.providerId === preset.id))
  )
  const orderedPresets = [
    ...visiblePresets.filter((preset) => !preset.debugOnly),
    ...visiblePresets.filter((preset) => preset.debugOnly),
  ]

  return orderedPresets.map((preset) => {
    const managedModel = preset.managedByCloud
      ? authorizedManagedModels.find((model) => model.providerId === preset.id)
      : undefined
    const disabled = !!managedModel && !managedModel.enabled
    const description = disabled
      ? t(
          managedModel.unavailableReason === 'disabled'
            ? 'settings.modelProviderServiceDisabled'
            : managedModel.unavailableReason === 'not-configured'
              ? 'settings.modelProviderServiceNotConfigured'
              : 'settings.modelProviderServiceCatalogUnavailable'
        )
      : preset.description
    return {
      value: preset.id,
      label: preset.label,
      description,
      disabled,
    }
  })
}

export function isProviderSettingsSelectionEnabled(
  provider: ChatProviderId,
  options: ReadonlyArray<SelectOption<ChatProviderId>>
): boolean {
  return options.some((option) => option.value === provider && !option.disabled)
}

export function useProviderModelSettings({
  initialProvider,
  providerRuntimeConfigs,
  setProviderRuntimeConfig,
  includeDebugProviders = false,
  managedModels = [],
  t,
}: UseProviderModelSettingsOptions): UseProviderModelSettingsReturn {
  const { messageLatest, tLatest } = useStableGlobalMessageWithProvidedT(t)
  const [selectedProvider, setSelectedProvider] = useState(initialProvider)
  const providerPreset = listDesktopModelProviderPresets(providerRuntimeConfigs).find(
    (preset) => preset.id === selectedProvider
  )
  const runtimeConfig = useMemo(
    () =>
      providerPreset &&
      resolveDesktopProviderRuntimeConfig(providerPreset.id, providerRuntimeConfigs),
    [providerRuntimeConfigs, providerPreset]
  )
  const { getProviderValidationState, hydrateProviderValidationState, runProviderValidation } =
    useProviderValidation(t, providerRuntimeConfigs)
  const shouldUsePassiveProviderValidation = !providerPreset?.apiKeyOptional
  const [apiKeyDrafts, setApiKeyDrafts] = useState<ProviderInputDrafts>({})
  const [baseURLDrafts, setBaseURLDrafts] = useState<ProviderInputDrafts>({})
  useEffect(() => {
    setApiKeyDrafts((drafts) =>
      releaseConfirmedProviderDrafts(drafts, providerRuntimeConfigs, 'apiKey')
    )
    setBaseURLDrafts((drafts) =>
      releaseConfirmedProviderDrafts(drafts, providerRuntimeConfigs, 'baseURL')
    )
  }, [providerRuntimeConfigs])
  const apiKeyValue =
    selectedProvider && runtimeConfig && providerPreset
      ? resolveProviderApiKeyInputValue(
          selectedProvider,
          apiKeyDrafts,
          runtimeConfig,
          providerPreset
        )
      : ''
  const baseURLValue =
    selectedProvider && runtimeConfig && providerPreset
      ? resolveProviderBaseURLInputValue(
          selectedProvider,
          baseURLDrafts,
          runtimeConfig,
          providerPreset
        )
      : ''
  const currentProviderValidationSignature =
    selectedProvider && providerPreset
      ? getProviderValidationSignature(selectedProvider, apiKeyValue, baseURLValue)
      : null
  const storedProviderValidationState =
    selectedProvider && providerPreset
      ? getProviderValidationState(selectedProvider, apiKeyValue, baseURLValue)
      : undefined
  const currentProviderValidationState =
    storedProviderValidationState?.signature === currentProviderValidationSignature
      ? storedProviderValidationState
      : undefined
  const defaultModel =
    providerPreset && runtimeConfig
      ? resolveRuntimeDefaultModel(providerPreset.id, runtimeConfig, providerRuntimeConfigs)
      : ''
  const handledProviderValidationSignatureRef = useRef<Nullable<string>>(null)

  const providerOptions = buildProviderSettingsOptions({
    presets: listDesktopModelProviderPresets(providerRuntimeConfigs),
    selectedProvider,
    providerRuntimeConfigs,
    includeDebugProviders,
    managedModels,
    t,
  })

  useEffect(() => {
    setSelectedProvider(initialProvider)
  }, [initialProvider])

  useEffect(() => {
    if (!selectedProvider || !providerPreset) return
    if (handledProviderValidationSignatureRef.current === currentProviderValidationSignature) return

    handledProviderValidationSignatureRef.current = currentProviderValidationSignature
    hydrateProviderValidationState(selectedProvider, apiKeyValue, baseURLValue, {
      autoValidate: shouldUsePassiveProviderValidation,
      useCache: shouldUsePassiveProviderValidation,
    })
  }, [
    apiKeyValue,
    baseURLValue,
    currentProviderValidationSignature,
    hydrateProviderValidationState,
    selectedProvider,
    providerPreset,
    shouldUsePassiveProviderValidation,
  ])

  const applyProviderPreset = useCallback(
    (provider: ChatProviderId): ChatConfig => {
      const nextPreset = getDesktopModelProviderPreset(provider, providerRuntimeConfigs)
      const nextRuntimeConfig = resolveDesktopProviderRuntimeConfig(
        provider,
        providerRuntimeConfigs
      )
      const nextApiKey = resolveProviderApiKeyInputValue(
        provider,
        apiKeyDrafts,
        nextRuntimeConfig,
        nextPreset
      )
      const nextBaseURL = resolveProviderBaseURLInputValue(
        provider,
        baseURLDrafts,
        nextRuntimeConfig,
        nextPreset
      )

      handledProviderValidationSignatureRef.current = getProviderValidationSignature(
        provider,
        nextApiKey,
        nextBaseURL
      )
      setSelectedProvider(provider)

      return {
        provider,
        model: resolveRuntimeDefaultModel(provider, nextRuntimeConfig, providerRuntimeConfigs),
      }
    },
    [apiKeyDrafts, baseURLDrafts, providerRuntimeConfigs]
  )

  const persistCurrentRuntimeConfig = useCallback(
    (patch: Partial<AgentProviderRuntimeConfig>): void => {
      if (!selectedProvider || !providerPreset) return
      void setProviderRuntimeConfig(selectedProvider, {
        enabled: true,
        defaultModel,
        baseURL: baseURLValue,
        ...patch,
      }).then((result) => {
        if (result.ok) return
        const releaseFailedDraft = (
          drafts: ProviderInputDrafts,
          value: string
        ): ProviderInputDrafts => {
          if (drafts[selectedProvider] !== value) return drafts
          const next = { ...drafts }
          delete next[selectedProvider]
          return next
        }
        if (isPresent(patch.apiKey))
          setApiKeyDrafts((drafts) => releaseFailedDraft(drafts, patch.apiKey!))
        if (isPresent(patch.baseURL))
          setBaseURLDrafts((drafts) => releaseFailedDraft(drafts, patch.baseURL!))
        messageLatest.current.error({
          title: tLatest.current('settings.providerConfigSaveFailed'),
          description: result.error.message,
        })
      })
    },
    [
      baseURLValue,
      defaultModel,
      selectedProvider,
      providerPreset,
      setProviderRuntimeConfig,
      messageLatest,
      tLatest,
    ]
  )

  const apiKeyHint = !providerPreset
    ? ''
    : providerPreset.defaultApiKey
      ? t('settings.apiKeyHintDefaultValue', { value: providerPreset.defaultApiKey })
      : providerPreset.apiKeyOptional
        ? t('settings.apiKeyHintOptional')
        : providerPreset.defaultApiKeyEnv
          ? t('settings.apiKeyHintFallback', { env: providerPreset.defaultApiKeyEnv })
          : t('settings.apiKeyHintDefault')

  const providerValidationActionLabel =
    currentProviderValidationState?.status === 'checking'
      ? t('settings.providerValidationCheckingAction')
      : currentProviderValidationState?.status === 'valid'
        ? t('settings.providerValidationVerified')
        : t('settings.providerValidationAction')

  const providerValidationActionDisabled =
    !providerPreset ||
    currentProviderValidationState?.status === 'checking' ||
    currentProviderValidationState?.status === 'valid' ||
    (isBlank(apiKeyValue) && !providerPreset.apiKeyOptional)

  const validateCurrentProvider = useCallback((): void => {
    if (!selectedProvider || !providerPreset || !runtimeConfig) return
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
    providerPreset,
  ])

  const updateApiKey = useCallback(
    (nextApiKey: string): void => {
      if (!selectedProvider || !providerPreset) return
      handledProviderValidationSignatureRef.current = getProviderValidationSignature(
        selectedProvider,
        nextApiKey,
        baseURLValue
      )
      setApiKeyDrafts((previous) => ({ ...previous, [selectedProvider]: nextApiKey }))
      persistCurrentRuntimeConfig({ apiKey: nextApiKey })
    },
    [baseURLValue, persistCurrentRuntimeConfig, selectedProvider, providerPreset]
  )

  const updateBaseURL = useCallback(
    (nextBaseURL: string): void => {
      if (!selectedProvider || !providerPreset) return
      handledProviderValidationSignatureRef.current = getProviderValidationSignature(
        selectedProvider,
        apiKeyValue,
        nextBaseURL
      )
      setBaseURLDrafts((previous) => ({ ...previous, [selectedProvider]: nextBaseURL }))
      persistCurrentRuntimeConfig({ baseURL: nextBaseURL })
    },
    [apiKeyValue, persistCurrentRuntimeConfig, selectedProvider, providerPreset]
  )

  const handleApiKeyBlur = useCallback((): void => {
    if (
      !providerPreset ||
      providerPreset.apiKeyOptional ||
      isBlank(apiKeyValue) ||
      currentProviderValidationState?.status === 'valid'
    )
      return

    validateCurrentProvider()
  }, [apiKeyValue, currentProviderValidationState?.status, providerPreset, validateCurrentProvider])

  const handleProviderValidationAction = useCallback((): void => {
    if (
      currentProviderValidationState?.status === 'checking' ||
      currentProviderValidationState?.status === 'valid'
    )
      return

    validateCurrentProvider()
  }, [currentProviderValidationState?.status, validateCurrentProvider])

  return {
    provider: {
      selected: selectedProvider,
      options: providerOptions,
      applyPreset: applyProviderPreset,
    },
    apiKey: {
      value: apiKeyValue,
      hint: apiKeyHint,
      update: updateApiKey,
      handleBlur: handleApiKeyBlur,
    },
    baseURL: {
      value: baseURLValue,
      update: updateBaseURL,
    },
    validation: {
      currentState: currentProviderValidationState,
      actionLabel: providerValidationActionLabel,
      actionDisabled: providerValidationActionDisabled,
      handleAction: handleProviderValidationAction,
    },
  }
}

export type { ProviderValidationState }
