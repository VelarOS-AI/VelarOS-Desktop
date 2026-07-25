import { isBlank, isEmpty,isFalse } from '@velaros-ai/core'
import {
  ChatProviderPresets,
  getDefaultProviderRuntimeConfig,
  getModelProviderManifest,
  getResolvedProviderModel,
  getVisibleProviderModels,
} from '@velaros-ai/core/constants/chat'
import {
  OllamaProviderId,
  resolveOllamaChatModel,
  resolveOllamaVisibleChatModels,
} from '@velaros-ai/core/constants/localModelEnv'
import {
  CustomModelProviderIds,
  isOpenRouterCompatibleProvider,
  OpenRouterFreeModelId,
} from '@velaros-ai/core/constants/modelCatalog'
import type {
  AgentProviderRuntimeConfig,
  ChatConfig,
  ChatProviderId,
  CloudManagedModelConfig,
  CloudManagedModelTier,
} from '@velaros-ai/core/types'

import type { MessageKey } from '@/i18n'

import {
  getCachedProviderValidation,
  getProviderValidationSignature,
} from './providerValidation.utils'

export interface ModelSelectOption {
  value: string
  label: string
  description?: string
  /** 面向选择列表的简短元数据，例如上下文容量；不要放长说明。 */
  meta?: string
  disabled?: boolean
}

export interface ProviderModelSelectOption {
  value: ChatProviderId
  label: string
  description?: string
  defaultModel: string
  models: ModelSelectOption[]
}

export interface BuildComposerModelOptionsArgs {
  provider: ChatProviderId
  defaultModel: string
  selectedModel: string
  options: ModelSelectOption[]
}

type Translate = (key: MessageKey, params?: Record<string, string | number>) => string
const VelarManagedTierOptionPrefix = 'velar-tier:'

export function toVelarManagedTierOptionValue(tier: CloudManagedModelTier): string {
  return `${VelarManagedTierOptionPrefix}${tier}`
}

export function getVelarManagedTierSelectionValue(managedModel: CloudManagedModelConfig): string {
  return toVelarManagedTierOptionValue(managedModel.routePolicy.selectedTier)
}

export function parseVelarManagedTierOptionValue(value: string): CloudManagedModelTier | undefined {
  if (!value.startsWith(VelarManagedTierOptionPrefix)) return undefined
  const tier = value.slice(VelarManagedTierOptionPrefix.length)
  return tier === 'free' ||
    tier === 'lite' ||
    tier === 'balance' ||
    tier === 'pro' ||
    tier === 'extra'
    ? tier
    : undefined
}

export function buildVelarManagedTierOptions(
  managedModel: CloudManagedModelConfig,
  t: Translate
): ModelSelectOption[] {
  return managedModel.routePolicy.tiers.map((tier) => ({
    value: toVelarManagedTierOptionValue(tier.tier),
    label: tier.displayName,
    disabled: tier.status !== 'available',
    description:
      tier.status === 'disabled'
        ? t('chat.modelTierDisabledByAdministrator')
        : tier.status === 'not-configured'
          ? t('chat.modelTierNotConfigured')
          : undefined,
  }))
}

export function createModelSelectOption(
  provider: ChatProviderId,
  model: string,
  t: Translate
): ModelSelectOption {
  const injectedModel = getModelProviderManifest(provider).providerScript?.models.find(
    (entry) => entry.id === model
  )
  if (injectedModel)
    return {
      value: model,
      label: injectedModel.label,
      disabled: isFalse(injectedModel.available),
    }

  if (isOpenRouterCompatibleProvider(provider) && model === OpenRouterFreeModelId)
    return {
      value: model,
      label: t('settings.openRouterFreeDebugLabel'),
      description: t('settings.openRouterFreeDebugHint'),
    }

  return {
    value: model,
    label: model,
  }
}

export function buildComposerModelOptions({
  provider: _provider,
  defaultModel: _defaultModel,
  selectedModel: _selectedModel,
  options,
}: BuildComposerModelOptionsArgs): ModelSelectOption[] {
  return options
}

function shouldIncludeRuntimeDefaultModel(provider: ChatProviderId, model: string): boolean {
  return (
    CustomModelProviderIds.includes(provider as (typeof CustomModelProviderIds)[number]) &&
    !isBlank(model)
  )
}

function isProviderRuntimeSelectableInChat(runtimeConfig: AgentProviderRuntimeConfig): boolean {
  if (!runtimeConfig.enabled) return false

  const manifest = getModelProviderManifest(runtimeConfig.provider)
  if (manifest.adapterKind === 'custom-js') return !isBlank(runtimeConfig.adapter?.source ?? '')

  if (runtimeConfig.provider === OllamaProviderId && manifest.apiKeyOptional) {
    const configuredModel = resolveOllamaChatModel() || runtimeConfig.defaultModel.trim()
    return (
      !isBlank(runtimeConfig.baseURL) &&
      !isBlank(configuredModel) &&
      configuredModel !== manifest.defaultModel
    )
  }

  const effectiveApiKey = runtimeConfig.apiKey || manifest.defaultApiKey || ''
  return manifest.apiKeyOptional || !isBlank(effectiveApiKey)
}

function mergeChatConfigRuntime(
  runtimeConfig: AgentProviderRuntimeConfig,
  config: ChatConfig
): AgentProviderRuntimeConfig {
  if (runtimeConfig.provider !== config.provider) return runtimeConfig

  return {
    ...runtimeConfig,
    enabled:
      getModelProviderManifest(runtimeConfig.provider).adapterKind === 'provider-script'
        ? runtimeConfig.enabled
        : true,
    apiKey: config.apiKey || runtimeConfig.apiKey,
    baseURL: config.baseURL || runtimeConfig.baseURL,
    defaultModel: config.model || runtimeConfig.defaultModel,
  }
}

/** provider-script 只有主进程确认脚本已注入并启用后，才允许出现在任何选择面。 */
export function isProviderAvailableForModelSelection(
  provider: ChatProviderId,
  providerRuntimeConfigs: AgentProviderRuntimeConfig[]
): boolean {
  const manifest = getModelProviderManifest(provider)
  if (manifest.adapterKind !== 'provider-script') return true

  return (
    providerRuntimeConfigs.find((runtimeConfig) => runtimeConfig.provider === provider) ??
    getDefaultProviderRuntimeConfig(provider)
  ).enabled
}

function resolveRuntimeConfig(
  provider: ChatProviderId,
  config: ChatConfig,
  providerRuntimeConfigs: AgentProviderRuntimeConfig[]
): AgentProviderRuntimeConfig {
  const runtimeConfig =
    providerRuntimeConfigs.find((item) => item.provider === provider) ??
    getDefaultProviderRuntimeConfig(provider)

  return mergeChatConfigRuntime(runtimeConfig, config)
}

export function isProviderRuntimeVisibleInChat(runtimeConfig: AgentProviderRuntimeConfig): boolean {
  if (!isProviderRuntimeSelectableInChat(runtimeConfig)) return false

  const manifest = getModelProviderManifest(runtimeConfig.provider)
  const effectiveApiKey = runtimeConfig.apiKey || manifest.defaultApiKey || ''
  if (isBlank(effectiveApiKey)) return false

  const signature = getProviderValidationSignature(
    runtimeConfig.provider,
    effectiveApiKey,
    runtimeConfig.baseURL || manifest.defaultBaseURL
  )

  return getCachedProviderValidation(signature)?.status === 'valid'
}

export function resolveEffectiveProviderModelSelection({
  config,
  providerRuntimeConfigs,
  selectedProvider,
  selectedModel,
}: {
  config: ChatConfig
  providerRuntimeConfigs: AgentProviderRuntimeConfig[]
  selectedProvider: Nullable<ChatProviderId>
  selectedModel: string
}): { provider: ChatProviderId; model: string } {
  const provider = selectedProvider ?? config.provider
  const runtimeConfig = resolveRuntimeConfig(provider, config, providerRuntimeConfigs)
  const defaultModel = provider === config.provider ? config.model : runtimeConfig.defaultModel
  const selectedModelValue = selectedModel.trim()
  const staleConfigModel =
    provider !== config.provider &&
    !isBlank(selectedModelValue) &&
    selectedModelValue === config.model.trim()
  const requestedModel = staleConfigModel ? defaultModel : selectedModelValue || defaultModel
  return {
    provider,
    model: getResolvedProviderModel(provider, requestedModel || undefined),
  }
}

export function buildAvailableProviderModelOptions({
  config,
  providerRuntimeConfigs,
  selectedProvider,
  selectedModel,
  managedModel,
  t,
}: {
  config: ChatConfig
  providerRuntimeConfigs: AgentProviderRuntimeConfig[]
  selectedProvider: Nullable<ChatProviderId>
  selectedModel: string
  managedModel?: CloudManagedModelConfig
  t: Translate
}): ProviderModelSelectOption[] {
  const effectiveSelection = resolveEffectiveProviderModelSelection({
    config,
    providerRuntimeConfigs,
    selectedProvider,
    selectedModel,
  })

  return ChatProviderPresets.flatMap((preset): ProviderModelSelectOption[] => {
    const runtimeConfig = resolveRuntimeConfig(preset.id, config, providerRuntimeConfigs)
    const isEffectiveSelectionProvider = effectiveSelection.provider === preset.id
    if (
      !isProviderRuntimeVisibleInChat(runtimeConfig) &&
      (!isEffectiveSelectionProvider || !isProviderRuntimeSelectableInChat(runtimeConfig))
    )
      return []

    const defaultModel = getResolvedProviderModel(
      preset.id,
      runtimeConfig.defaultModel || preset.defaultModel || undefined
    )
    const selectedProviderModel =
      effectiveSelection.provider === preset.id ? effectiveSelection.model : ''
    const modelValues =
      preset.id === OllamaProviderId
        ? resolveOllamaVisibleChatModels(defaultModel, selectedProviderModel)
        : [
            shouldIncludeRuntimeDefaultModel(preset.id, defaultModel) ? defaultModel : '',
            ...getVisibleProviderModels(preset.id, preset.modelSuggestions),
          ].filter((model, index, list) => !isBlank(model) && list.indexOf(model) === index)
    const baseOptions =
      preset.id === 'velar' && managedModel
        ? buildVelarManagedTierOptions(managedModel, t)
        : modelValues.map((model) => createModelSelectOption(preset.id, model, t))
    const models = buildComposerModelOptions({
      provider: preset.id,
      defaultModel,
      selectedModel:
        effectiveSelection.provider === preset.id ? effectiveSelection.model : defaultModel,
      options: baseOptions,
    })

    if (isEmpty(models)) return []

    return [
      {
        value: preset.id,
        label: preset.label,
        description: preset.description,
        defaultModel:
          preset.id === 'velar' && managedModel
            ? getVelarManagedTierSelectionValue(managedModel)
            : defaultModel,
        models,
      },
    ]
  })
}
