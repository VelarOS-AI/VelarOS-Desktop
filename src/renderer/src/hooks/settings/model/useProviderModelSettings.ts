import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ChatConfig, CloudManagedModelConfig } from '@velaros/ipc'

import type { SelectOption } from '@velaros-ai/ui/primitives/forms/Select'
import { isBlank } from '@velaros-ai/velaros/core'
import type { Result } from '@velaros-ai/velaros/core/result'
import type {
  AgentProviderRuntimeConfig,
  ChatProviderId,
  ModelProviderPreset,
} from '@velaros-ai/velaros/model/contracts'

import {
  type ProviderConnection,
  desktopProviderProtocol,
  getDesktopModelProviderPreset,
  isDesktopGateway,
  listDesktopModelProviderPresets,
  resolveDesktopProviderModel,
  resolveDesktopProviderRuntimeConfig,
} from '@shared/DesktopModelCatalog'
import {
  type ProviderValidationState,
  useProviderValidation,
} from '@/hooks/settings/model/useProviderValidation'
import { type MessageKey } from '@/i18n/messages/index'
import { isManagedModelServiceAuthorized } from '@/runtime/account/cloudAccountModel'
import { isProviderAvailableForModelSelection } from '@/utils/model/modelOptions.utils'
import { getProviderValidationSignature } from '@/utils/model/providerValidation.utils'

type Translate = (key: MessageKey, params?: Record<string, string | number>) => string

interface UseProviderModelSettingsOptions {
  initialProvider: Nullable<ChatProviderId>
  providerRuntimeConfigs: ProviderConnection[]
  setProviderRuntimeConfig: (
    provider: AgentProviderRuntimeConfig['provider'],
    patch: Partial<ProviderConnection>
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
    selectConnection: (provider: ChatProviderId) => void
  }
  displayName: { value: string; update: (name: string) => void; handleBlur: () => void }
  apiKey: {
    value: string
    hint: string
    update: (nextApiKey: string) => void
    handleBlur: () => void
  }
  baseURL: {
    value: string
    update: (nextBaseURL: string) => void
    handleBlur: () => void
  }
  validation: {
    currentState?: ProviderValidationState
    actionLabel: string
    actionDisabled: boolean
    handleAction: () => void
  }
}

type ProviderInputDrafts = Partial<Record<ChatProviderId, string>>

function resolveProviderInputValue(
  provider: ChatProviderId,
  drafts: ProviderInputDrafts,
  persistedValue: string
): string {
  if (Object.hasOwn(drafts, provider)) return drafts[provider] ?? ''
  return persistedValue
}

export function resolveProviderApiKeyInputValue(
  provider: ChatProviderId,
  drafts: ProviderInputDrafts,
  runtimeConfig: Pick<AgentProviderRuntimeConfig, 'apiKey'>
): string {
  return resolveProviderInputValue(provider, drafts, runtimeConfig.apiKey)
}

export function resolveProviderBaseURLInputValue(
  provider: ChatProviderId,
  drafts: ProviderInputDrafts,
  runtimeConfig: Pick<AgentProviderRuntimeConfig, 'baseURL'>
): string {
  return resolveProviderInputValue(provider, drafts, runtimeConfig.baseURL)
}

function resolveRuntimeDefaultModel(
  provider: ChatProviderId,
  runtimeConfig: AgentProviderRuntimeConfig,
  providerRuntimeConfigs: ProviderConnection[]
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
  providerRuntimeConfigs: ProviderConnection[]
  includeDebugProviders: boolean
  managedModels?: readonly CloudManagedModelConfig[]
  t: Translate
}): Array<SelectOption<ChatProviderId>> {
  const authorizedManagedModels = managedModels.filter(isManagedModelServiceAuthorized)
  const visiblePresets = presets.filter(
    (preset) =>
      desktopProviderProtocol(preset.id) === preset.id &&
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
      label: isDesktopGateway(preset.id)
        ? getDesktopModelProviderPreset(preset.id).label
        : preset.label,
      description,
      disabled,
    }
  })
}

/** 首组沿用内置协议标识；清空后只保留厂商入口。其余连接按保存顺序显示。 */
export function listProviderSettingsConnections(
  protocol: ChatProviderId,
  configs: readonly ProviderConnection[]
): ProviderConnection[] {
  if (!isDesktopGateway(protocol)) return []
  const preset = getDesktopModelProviderPreset(protocol)
  return configs.filter((row) => {
    if (desktopProviderProtocol(row.provider) !== protocol) return false
    return (
      row.provider !== protocol ||
      row.enabled ||
      !!row.displayName?.trim() ||
      !!row.defaultModel.trim() ||
      (!!row.baseURL.trim() && row.baseURL !== preset.defaultBaseURL)
    )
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
  const { getProviderValidationState, runProviderValidation } = useProviderValidation(
    t,
    providerRuntimeConfigs
  )
  const [nameDrafts, setNameDrafts] = useState<ProviderInputDrafts>({})
  const [apiKeyDrafts, setApiKeyDrafts] = useState<ProviderInputDrafts>({})
  const [baseURLDrafts, setBaseURLDrafts] = useState<ProviderInputDrafts>({})
  const draftWrites = useRef(new Map<string, object>())
  useEffect(() => {
    const writes = draftWrites.current
    return () => writes.clear()
  }, [])
  const apiKeyValue =
    selectedProvider && runtimeConfig && providerPreset
      ? resolveProviderApiKeyInputValue(selectedProvider, apiKeyDrafts, runtimeConfig)
      : ''
  const baseURLValue =
    selectedProvider && runtimeConfig && providerPreset
      ? resolveProviderBaseURLInputValue(selectedProvider, baseURLDrafts, runtimeConfig)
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

  const applyProviderPreset = useCallback(
    (provider: ChatProviderId): ChatConfig => {
      const nextRuntimeConfig = resolveDesktopProviderRuntimeConfig(
        provider,
        providerRuntimeConfigs
      )
      setSelectedProvider(provider)

      return {
        provider,
        model: resolveRuntimeDefaultModel(provider, nextRuntimeConfig, providerRuntimeConfigs),
      }
    },
    [providerRuntimeConfigs]
  )

  const persistInputDraft = useCallback(
    (field: 'apiKey' | 'baseURL' | 'displayName', drafts: ProviderInputDrafts): void => {
      if (!selectedProvider || !runtimeConfig || !Object.hasOwn(drafts, selectedProvider)) return
      const value = drafts[selectedProvider] ?? ''
      const writeKey = `${selectedProvider}:${field}`
      const ticket = {}
      draftWrites.current.set(writeKey, ticket)
      // 只提交失焦字段；后续输入会撤销本次回执释放草稿的权限。
      void setProviderRuntimeConfig(selectedProvider, {
        [field]: value,
        ...(field !== 'displayName' && isDesktopGateway(selectedProvider) ? { enabled: true } : {}),
      }).then((result) => {
        if (!result.ok || draftWrites.current.get(writeKey) !== ticket) return
        const releaseAcknowledgedDraft = (drafts: ProviderInputDrafts): ProviderInputDrafts => {
          if (draftWrites.current.get(writeKey) !== ticket) return drafts
          if (drafts[selectedProvider] !== value) return drafts
          const next = { ...drafts }
          delete next[selectedProvider]
          return next
        }
        if (field === 'apiKey') setApiKeyDrafts(releaseAcknowledgedDraft)
        else if (field === 'baseURL') setBaseURLDrafts(releaseAcknowledgedDraft)
        else setNameDrafts(releaseAcknowledgedDraft)
      })
    },
    [selectedProvider, runtimeConfig, setProviderRuntimeConfig]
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
    (isDesktopGateway(providerPreset.id) && isBlank(baseURLValue)) ||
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
      draftWrites.current.delete(`${selectedProvider}:apiKey`)
      setApiKeyDrafts((previous) => ({ ...previous, [selectedProvider]: nextApiKey }))
    },
    [selectedProvider, providerPreset]
  )

  const updateBaseURL = useCallback(
    (nextBaseURL: string): void => {
      if (!selectedProvider || !providerPreset) return
      draftWrites.current.delete(`${selectedProvider}:baseURL`)
      setBaseURLDrafts((previous) => ({ ...previous, [selectedProvider]: nextBaseURL }))
    },
    [selectedProvider, providerPreset]
  )

  const handleApiKeyBlur = useCallback((): void => {
    persistInputDraft('apiKey', apiKeyDrafts)
  }, [apiKeyDrafts, persistInputDraft])

  const handleBaseURLBlur = useCallback((): void => {
    persistInputDraft('baseURL', baseURLDrafts)
  }, [baseURLDrafts, persistInputDraft])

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
      selectConnection: setSelectedProvider,
    },
    displayName: {
      value: selectedProvider
        ? resolveProviderInputValue(selectedProvider, nameDrafts, runtimeConfig?.displayName ?? '')
        : '',
      update: (name) => {
        if (!selectedProvider) return
        draftWrites.current.delete(selectedProvider + ':displayName')
        setNameDrafts((previous) => ({ ...previous, [selectedProvider]: name }))
      },
      handleBlur: () => persistInputDraft('displayName', nameDrafts),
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
      handleBlur: handleBaseURLBlur,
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
