import type {
  CloudManagedModelConfig,
  CloudManagedModelProviderId,
  CloudManagedModelUseCase,
  CloudVelarDevManagedModelConfig,
  CloudVelarManagedModelConfig,
} from '@velaros/ipc'
import type { ChatConfig } from '@velaros/ipc'

import { isEmpty } from '@velaros-ai/velaros/core'
import type {
  AgentProviderRuntimeConfig,
  ChatProviderId,
  ProviderModelCatalog,
} from '@velaros-ai/velaros/model/contracts'

import {
  getDesktopAvailableProviderModels,
  isDesktopModelProviderIdSupported,
  listDesktopModelProviderPresets,
  resolveDesktopProviderModel,
  resolveDesktopProviderRuntimeConfig,
} from '@shared/DesktopModelCatalog'
import { type MessageKey } from '@/i18n/messages/index'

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

const MediaModelLabels = {
  image: 'chat.generatedMediaModelImage',
  video: 'chat.generatedMediaModelVideo',
  audio: 'chat.generatedMediaModelAudio',
} satisfies Record<'image' | 'video' | 'audio', MessageKey>

type Translate = (key: MessageKey, params?: Record<string, string | number>) => string
const VelarManagedModelOptionPrefix = 'velar-model:'

function toVelarManagedModelOptionValue(model: string): string {
  return `${VelarManagedModelOptionPrefix}${model}`
}

export function getVelarManagedModelSelectionValue(
  managedModel: CloudVelarManagedModelConfig,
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

function parseVelarManagedModelOptionValue(value: string): string | undefined {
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
  model: CloudVelarManagedModelConfig['routePolicy']['models'][number],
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
  ].filter((value) => !!value)
}

function buildManagedModelHelp(
  model: CloudVelarManagedModelConfig['routePolicy']['models'][number],
  pricingDescription: Nullable<string>,
  t: Translate
): string | undefined {
  const capabilities = buildManagedModelCapabilityLabels(model, t)
  const context = model.contextLength
    ? t('chat.modelOpenRouterContext', {
        tokens: new Intl.NumberFormat('en-US').format(model.contextLength),
      })
    : undefined
  const strengths = !isEmpty(capabilities)
    ? t('chat.modelOpenRouterStrengths', { capabilities: capabilities.join(' · ') })
    : undefined
  const details = [model.description, strengths, context, pricingDescription].filter(
    (value) => !!value
  )
  return !isEmpty(details) ? details.join('\n') : undefined
}

export function buildVelarManagedModelOptions(
  managedModel: CloudVelarManagedModelConfig,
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
          : null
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

export function buildVelarDevManagedModelOptions(
  managedModel: CloudVelarDevManagedModelConfig,
  t: Translate
): ModelSelectOption[] {
  return managedModel.models
    .toSorted((left, right) => (right.created ?? 0) - (left.created ?? 0))
    .map((model) => ({
      value: model.id,
      label: model.label,
      disabled: model.status !== 'available',
      description:
        model.status === 'not-configured' ? t('chat.modelTierNotConfigured') : model.ownedBy,
    }))
}

export function getCloudManagedModelSelectionValue(
  managedModel: CloudManagedModelConfig,
  useCase?: CloudManagedModelUseCase,
  sessionModel?: string
): string {
  const explicitModel = sessionModel?.trim()
  if (!useCase && explicitModel)
    return managedModel.providerId === 'velaros'
      ? toVelarManagedModelOptionValue(explicitModel)
      : explicitModel

  if (managedModel.providerId === 'velaros')
    return getVelarManagedModelSelectionValue(managedModel, useCase, sessionModel)

  const candidates = [
    sessionModel,
    managedModel.defaultModel,
    managedModel.models.find((model) => model.status === 'available')?.id,
  ]
  return (
    candidates.find(
      (candidate): candidate is string =>
        !!candidate &&
        managedModel.models.some((model) => model.id === candidate && model.status === 'available')
    ) ?? ''
  )
}

export function parseCloudManagedModelOptionValue(
  providerId: CloudManagedModelProviderId,
  value: string
): string | undefined {
  return providerId === 'velaros'
    ? parseVelarManagedModelOptionValue(value)
    : value.trim() || undefined
}

function buildCloudManagedModelOptions(
  managedModel: CloudManagedModelConfig,
  t: Translate,
  useCase?: CloudManagedModelUseCase
): ModelSelectOption[] {
  return managedModel.providerId === 'velaros'
    ? buildVelarManagedModelOptions(managedModel, t, useCase)
    : buildVelarDevManagedModelOptions(managedModel, t)
}

/** 脚本供应商由主进程的最新运行配置决定是否出现在设置目录中。 */
export function isProviderAvailableForModelSelection(
  provider: ChatProviderId,
  providerRuntimeConfigs: AgentProviderRuntimeConfig[]
): boolean {
  if (!isDesktopModelProviderIdSupported(provider)) return false
  const manifest = listDesktopModelProviderPresets(providerRuntimeConfigs).find(
    (preset) => preset.id === provider
  )
  if (!manifest) return false
  if (manifest.adapterKind !== 'provider-script') return true
  return !!providerRuntimeConfigs.find((runtimeConfig) => runtimeConfig.provider === provider)
    ?.enabled
}

export function resolveEffectiveProviderModelSelection({
  config,
  providerRuntimeConfigs,
  selectedProvider,
  selectedModel,
}: {
  config: Nullable<ChatConfig>
  providerRuntimeConfigs: AgentProviderRuntimeConfig[]
  selectedProvider: Nullable<ChatProviderId>
  selectedModel: string
}): Nullable<ChatConfig> {
  const provider = selectedProvider ?? config?.provider
  if (!provider) return null
  const explicitModel = selectedModel.trim()
  if (explicitModel) return { provider, model: explicitModel }
  const runtimeConfig = providerRuntimeConfigs.find((runtime) => runtime.provider === provider)
  const defaultModel =
    config && provider === config.provider ? config.model : runtimeConfig?.defaultModel
  const requestedModel = defaultModel || ''
  const preset = listDesktopModelProviderPresets(providerRuntimeConfigs).find(
    (entry) => entry.id === provider
  )
  return {
    provider,
    model: preset
      ? resolveDesktopProviderModel(provider, requestedModel || undefined, providerRuntimeConfigs)
      : requestedModel,
  }
}

export function buildAvailableProviderModelOptions({
  config,
  providerRuntimeConfigs,
  selectedProvider,
  selectedModel,
  managedModels,
  providerCatalogs = {},
  t,
}: {
  config: Nullable<ChatConfig>
  providerRuntimeConfigs: AgentProviderRuntimeConfig[]
  selectedProvider: Nullable<ChatProviderId>
  selectedModel: string
  managedModels?: readonly CloudManagedModelConfig[]
  providerCatalogs?: Partial<Record<ChatProviderId, ProviderModelCatalog>>
  t: Translate
}): ProviderModelSelectOption[] {
  const effectiveSelection = resolveEffectiveProviderModelSelection({
    config,
    providerRuntimeConfigs,
    selectedProvider,
    selectedModel,
  })
  const resolvedManagedModels = managedModels ?? []

  const presets = listDesktopModelProviderPresets(providerRuntimeConfigs)
  const options = presets.flatMap((preset): ProviderModelSelectOption[] => {
    const managed = preset.managedByCloud
      ? resolvedManagedModels.find((entry) => entry.providerId === preset.id)
      : undefined
    const runtime = resolveDesktopProviderRuntimeConfig(preset.id, providerRuntimeConfigs)
    let models: ModelSelectOption[]
    if (preset.managedByCloud) {
      if (!managed || !managed.enabled || managed.unavailableReason === 'not-authorized') return []
      models = buildCloudManagedModelOptions(managed, t, undefined).filter(
        (model) => !model.disabled
      )
    } else {
      if (
        !runtime.enabled ||
        (!preset.apiKeyOptional && isEmpty((runtime.apiKey || preset.defaultApiKey || '').trim()))
      )
        return []
      const catalog = providerCatalogs[preset.id]
      if (!catalog || catalog.provider !== preset.id) return []
      const signature = getProviderValidationSignature(
        preset.id,
        runtime.apiKey || preset.defaultApiKey || '',
        runtime.baseURL || preset.defaultBaseURL
      )
      if (getCachedProviderValidation(signature)?.status !== 'valid') return []
      models = getDesktopAvailableProviderModels(catalog).map((entry) => ({
        value: entry.id.trim(),
        label: entry.label || entry.id.trim(),
        meta: entry.mediaGeneration ? t(MediaModelLabels[entry.mediaGeneration]) : undefined,
        disabled: false,
      }))
    }
    if (isEmpty(models)) return []
    const sessionModel = effectiveSelection?.provider === preset.id ? selectedModel : undefined
    const preferred = managed
      ? getCloudManagedModelSelectionValue(managed, undefined, sessionModel)
      : effectiveSelection && effectiveSelection.provider === preset.id
        ? effectiveSelection.model
        : runtime.defaultModel
    const defaultModel = models.some((model) => model.value === preferred)
      ? preferred
      : models[0].value
    return [
      {
        value: preset.id,
        label: preset.label,
        description: preset.description,
        defaultModel,
        models,
      },
    ]
  })
  if (!effectiveSelection || !selectedModel.trim()) return options

  const { provider, model } = effectiveSelection
  const managed = resolvedManagedModels.find((entry) => entry.providerId === provider)
  const value = managed?.providerId === 'velaros' ? toVelarManagedModelOptionValue(model) : model
  const availableProvider = options.find((entry) => entry.value === provider)
  if (availableProvider?.models.some((option) => option.value === value)) return options

  // 目录暂时缺席时保留当前模型的显示与身份；用户仍可明确选择其它可用模型。
  const retained = { value, label: model, disabled: true }
  if (availableProvider) availableProvider.models.push(retained)
  else
    options.unshift({
      value: provider,
      label: presets.find((preset) => preset.id === provider)?.label ?? provider,
      defaultModel: value,
      models: [retained],
    })
  return options
}
