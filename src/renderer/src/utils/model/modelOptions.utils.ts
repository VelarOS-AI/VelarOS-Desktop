import { isBlank, isEmpty, isFalse } from '@velaros-ai/core'
import {
  CustomModelProviderIds,
  isOpenRouterCompatibleProvider,
  OllamaProviderId,
  OpenRouterFreeModelId,
  resolveOllamaChatModel,
  resolveOllamaVisibleChatModels,
} from '@velaros-ai/model/catalog'
import type {
  AgentProviderRuntimeConfig,
  ChatProviderId,
  ProviderModelCatalog,
} from '@velaros-ai/model/contracts'

import type { CloudManagedModelConfig, CloudManagedModelUseCase } from '@velaros/ipc'
import type { ChatConfig } from '@velaros/ipc'

import { getSpaceDescriptor } from '@shared/capabilities/DesktopCapabilityScopeDescriptors'
import type { WorkspaceSpaceKind as WorkspaceSpaceKindValue } from '@shared/capabilities/DesktopCapabilityScopes'
import {
  getDesktopDefaultProviderRuntimeConfig,
  getDesktopModelProviderPreset,
  getDesktopVisibleProviderModels,
  listDesktopModelProviderPresets,
  resolveDesktopProviderModel,
} from '@shared/model/DesktopModelCatalog'
import type { MessageKey } from '@/i18n'

import {
  getCachedProviderValidation,
  getProviderValidationSignature,
} from './providerValidation.utils'

interface ModelSelectOption {
  value: string
  label: string
  description?: string
  /** 面向选择列表的简短元数据，例如上下文容量；不要放长说明。 */
  meta?: string
  /** 右侧问号展示的完整模型说明。 */
  help?: string
  disabled?: boolean
}

interface ProviderModelSelectOption {
  value: ChatProviderId
  label: string
  description?: string
  defaultModel: string
  models: ModelSelectOption[]
}

interface BuildComposerModelOptionsArgs {
  provider: ChatProviderId
  defaultModel: string
  selectedModel: string
  options: ModelSelectOption[]
}

type Translate = (key: MessageKey, params?: Record<string, string | number>) => string
const VelarManagedModelOptionPrefix = 'velar-model:'

function toVelarManagedModelOptionValue(model: string): string {
  return `${VelarManagedModelOptionPrefix}${model}`
}

export function getVelarManagedModelUseCase(
  workspaceSpace: WorkspaceSpaceKindValue
): CloudManagedModelUseCase {
  const toolScope = getSpaceDescriptor(workspaceSpace).toolScope
  if (toolScope === 'browser') return 'browser'
  if (toolScope === 'project' || toolScope === 'engine') return 'project'
  return 'daily'
}

export function getVelarManagedModelSelectionValue(
  managedModel: CloudManagedModelConfig,
  useCase?: CloudManagedModelUseCase,
  sessionModel?: string
): string {
  const choices = useCase
    ? managedModel.routePolicy.models.filter((model) => model.useCases.includes(useCase))
    : managedModel.routePolicy.models
  const candidates = [
    sessionModel,
    managedModel.routePolicy.selectedModel,
    useCase ? managedModel.routePolicy.defaults?.[useCase] : undefined,
    choices[0]?.id,
  ]
  const selectedModel = candidates.find(
    (candidate): candidate is string =>
      !!candidate && choices.some((model) => model.id === candidate)
  )
  return selectedModel ? toVelarManagedModelOptionValue(selectedModel) : managedModel.defaultModel
}

export function parseVelarManagedModelOptionValue(value: string): string | undefined {
  if (!value.startsWith(VelarManagedModelOptionPrefix)) return undefined
  const model = value.slice(VelarManagedModelOptionPrefix.length).trim()
  return model || undefined
}

function formatManagedModelPrice(value: number): string {
  return new Intl.NumberFormat('en-US', {
    minimumFractionDigits: value < 1 ? 2 : 0,
    maximumFractionDigits: value < 1 ? 4 : 2,
  }).format(value)
}

function buildManagedModelCapabilityLabels(
  model: CloudManagedModelConfig['routePolicy']['models'][number],
  t: Translate
): string[] {
  const modalities = new Set(model.inputModalities ?? [])
  const parameters = new Set(model.supportedParameters ?? [])
  return [
    modalities.has('image') ? t('chat.modelCapabilityImage') : '',
    modalities.has('file') ? t('chat.modelCapabilityFile') : '',
    modalities.has('audio') ? t('chat.modelCapabilityAudio') : '',
    modalities.has('video') ? t('chat.modelCapabilityVideo') : '',
    parameters.has('tools') ? t('chat.modelCapabilityTools') : '',
    parameters.has('reasoning') || parameters.has('include_reasoning')
      ? t('chat.modelCapabilityReasoning')
      : '',
    parameters.has('structured_outputs') || parameters.has('response_format')
      ? t('chat.modelCapabilityStructuredOutput')
      : '',
  ].filter(Boolean)
}

function buildManagedModelHelp(
  model: CloudManagedModelConfig['routePolicy']['models'][number],
  pricingDescription: string | undefined,
  t: Translate
): string | undefined {
  const capabilities = buildManagedModelCapabilityLabels(model, t)
  const context = model.contextLength
    ? t('chat.modelOpenRouterContext', {
        tokens: new Intl.NumberFormat('en-US').format(model.contextLength),
      })
    : undefined
  const strengths =
    capabilities.length > 0
      ? t('chat.modelOpenRouterStrengths', { capabilities: capabilities.join(' · ') })
      : undefined
  const details = [model.description, strengths, context, pricingDescription].filter(Boolean)
  return details.length > 0 ? details.join('\n') : undefined
}

export function buildVelarManagedModelOptions(
  managedModel: CloudManagedModelConfig,
  t: Translate,
  useCase?: CloudManagedModelUseCase
): ModelSelectOption[] {
  return managedModel.routePolicy.models
    .filter((model) => !useCase || model.useCases.includes(useCase))
    .sort((left, right) => left.rank - right.rank)
    .map((model) => {
      const inputPrice = model.pricing
        ? formatManagedModelPrice(model.pricing.inputUsdPerMillion)
        : undefined
      const outputPrice = model.pricing
        ? formatManagedModelPrice(model.pricing.outputUsdPerMillion)
        : undefined
      const pricingDescription =
        inputPrice && outputPrice
          ? t('chat.modelOpenRouterPrice', { input: inputPrice, output: outputPrice })
          : undefined
      return {
        value: toVelarManagedModelOptionValue(model.id),
        label: model.label,
        help: buildManagedModelHelp(model, pricingDescription, t),
        disabled: model.status !== 'available',
        description:
          model.status === 'disabled'
            ? t('chat.modelTierDisabledByAdministrator')
            : model.status === 'not-configured'
              ? t('chat.modelTierNotConfigured')
              : model.upstreamName,
      }
    })
}

function createModelSelectOption(
  provider: ChatProviderId,
  model: string,
  t: Translate,
  providerRuntimeConfigs: AgentProviderRuntimeConfig[] = []
): ModelSelectOption {
  const injectedModel = getDesktopModelProviderPreset(
    provider,
    providerRuntimeConfigs
  ).providerScript?.models.find((entry) => entry.id === model)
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

function buildComposerModelOptions({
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

function isChatModelOptionVisible(model: string): boolean {
  const normalized = model.trim().toLowerCase()
  return !isBlank(normalized) && normalized !== 'auto'
}

function isProviderRuntimeSelectableInChat(
  runtimeConfig: AgentProviderRuntimeConfig,
  providerRuntimeConfigs: AgentProviderRuntimeConfig[]
): boolean {
  if (!runtimeConfig.enabled) return false

  const manifest = getDesktopModelProviderPreset(runtimeConfig.provider, providerRuntimeConfigs)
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
  config: ChatConfig,
  providerRuntimeConfigs: AgentProviderRuntimeConfig[]
): AgentProviderRuntimeConfig {
  if (runtimeConfig.provider !== config.provider) return runtimeConfig

  return {
    ...runtimeConfig,
    enabled:
      getDesktopModelProviderPreset(runtimeConfig.provider, providerRuntimeConfigs).adapterKind ===
      'provider-script'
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
  const manifest = getDesktopModelProviderPreset(provider, providerRuntimeConfigs)
  if (manifest.adapterKind !== 'provider-script') return true

  return (
    providerRuntimeConfigs.find((runtimeConfig) => runtimeConfig.provider === provider) ??
    getDesktopDefaultProviderRuntimeConfig(provider, providerRuntimeConfigs)
  ).enabled
}

function resolveRuntimeConfig(
  provider: ChatProviderId,
  config: ChatConfig,
  providerRuntimeConfigs: AgentProviderRuntimeConfig[]
): AgentProviderRuntimeConfig {
  const runtimeConfig =
    providerRuntimeConfigs.find((item) => item.provider === provider) ??
    getDesktopDefaultProviderRuntimeConfig(provider, providerRuntimeConfigs)

  return mergeChatConfigRuntime(runtimeConfig, config, providerRuntimeConfigs)
}

function isProviderRuntimeVisibleInChat(
  runtimeConfig: AgentProviderRuntimeConfig,
  providerRuntimeConfigs: AgentProviderRuntimeConfig[] = [runtimeConfig]
): boolean {
  if (!isProviderRuntimeSelectableInChat(runtimeConfig, providerRuntimeConfigs)) return false

  const manifest = getDesktopModelProviderPreset(runtimeConfig.provider, providerRuntimeConfigs)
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
    model: resolveDesktopProviderModel(
      provider,
      requestedModel || undefined,
      providerRuntimeConfigs
    ),
  }
}

export function buildAvailableProviderModelOptions({
  config,
  providerRuntimeConfigs,
  selectedProvider,
  selectedModel,
  managedModel,
  providerCatalogs = {},
  workspaceSpace,
  t,
}: {
  config: ChatConfig
  providerRuntimeConfigs: AgentProviderRuntimeConfig[]
  selectedProvider: Nullable<ChatProviderId>
  selectedModel: string
  managedModel?: CloudManagedModelConfig
  providerCatalogs?: Partial<Record<ChatProviderId, ProviderModelCatalog>>
  workspaceSpace?: WorkspaceSpaceKindValue
  t: Translate
}): ProviderModelSelectOption[] {
  const effectiveSelection = resolveEffectiveProviderModelSelection({
    config,
    providerRuntimeConfigs,
    selectedProvider,
    selectedModel,
  })

  return listDesktopModelProviderPresets(providerRuntimeConfigs).flatMap(
    (preset): ProviderModelSelectOption[] => {
      // Velar 是后台授权能力。没有 Cloud 下发的有效配置时必须彻底隐藏，不能回退到
      // Platform 共享目录，否则会把内部 auto / embedding 别名暴露成用户选项。
      if (preset.id === 'velar' && (!managedModel || !managedModel.enabled)) return []
      const runtimeConfig = resolveRuntimeConfig(preset.id, config, providerRuntimeConfigs)
      const isEffectiveSelectionProvider = effectiveSelection.provider === preset.id
      if (
        !isProviderRuntimeVisibleInChat(runtimeConfig, providerRuntimeConfigs) &&
        (!isEffectiveSelectionProvider ||
          !isProviderRuntimeSelectableInChat(runtimeConfig, providerRuntimeConfigs))
      )
        return []

      const defaultModel = resolveDesktopProviderModel(
        preset.id,
        runtimeConfig.defaultModel || preset.defaultModel || undefined,
        providerRuntimeConfigs
      )
      const selectedProviderModel =
        effectiveSelection.provider === preset.id ? effectiveSelection.model : ''
      const providerCatalog = providerCatalogs[preset.id]
      const modelValues =
        preset.id === OllamaProviderId
          ? resolveOllamaVisibleChatModels(defaultModel, selectedProviderModel)
          : [
              shouldIncludeRuntimeDefaultModel(preset.id, defaultModel) ? defaultModel : '',
              ...getDesktopVisibleProviderModels(
                preset.id,
                preset.modelSuggestions,
                providerRuntimeConfigs
              ),
            ].filter(
              (model, index, list) =>
                isChatModelOptionVisible(model) && list.indexOf(model) === index
            )
      const baseOptions =
        preset.id === 'velar' && managedModel
          ? buildVelarManagedModelOptions(
              managedModel,
              t,
              workspaceSpace ? getVelarManagedModelUseCase(workspaceSpace) : undefined
            )
          : providerCatalog?.provider === preset.id && providerCatalog.models.length > 0
            ? providerCatalog.models
                .filter((entry) => isChatModelOptionVisible(entry.id))
                .map((entry) => ({
                  value: entry.id,
                  label: entry.label || entry.id,
                  disabled: entry.available === false,
                }))
            : modelValues.map((model) =>
                createModelSelectOption(preset.id, model, t, providerRuntimeConfigs)
              )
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
              ? getVelarManagedModelSelectionValue(
                  managedModel,
                  workspaceSpace ? getVelarManagedModelUseCase(workspaceSpace) : undefined,
                  selectedModel
                )
              : isChatModelOptionVisible(defaultModel)
                ? defaultModel
                : (models.find((model) => !model.disabled)?.value ?? ''),
          models,
        },
      ]
    }
  )
}
