import type { AuxiliaryModelConfig } from '@velaros/ipc'

import { first, isBlank } from '@velaros-ai/core'
import { modelCatalog } from '@velaros-ai/model/catalog'
import { DefaultProviderModels, ModelProviderOperationalManifests } from '@velaros-ai/model/catalog'
import type {
  AgentProviderRuntimeConfig,
  ChatProviderId,
  ModelProviderPreset,
  ProviderScriptManifest,
} from '@velaros-ai/model/contracts'

function createInjectedPreset(manifest: ProviderScriptManifest): ModelProviderPreset {
  return {
    id: manifest.id,
    label: manifest.label,
    description: manifest.description,
    defaultBaseURL: manifest.defaultBaseURL,
    defaultApiKey: manifest.defaultApiKey,
    apiKeyOptional: manifest.apiKeyOptional,
    baseURLConfigurable: manifest.baseURLConfigurable,
    enabledByDefault: manifest.enabledByDefault,
    adapterKind: 'provider-script',
    validationKind: 'provider-script',
    providerScript: manifest,
    modelSuggestions: manifest.models.map((model) => model.id),
    defaultModel: manifest.defaultModel,
  }
}

export const BuiltInDesktopModelProviderPresets: readonly ModelProviderPreset[] =
  ModelProviderOperationalManifests.filter(isDesktopModelProviderPresetSupported).map(
    (manifest) => {
      const sharedSuggestions = modelCatalog.suggestedModels(manifest.id)
      const modelSuggestions =
        manifest.id === 'openai-compatible-gateway'
          ? sharedSuggestions.filter((model) => model.trim().toLowerCase() !== 'auto')
          : sharedSuggestions
      return {
        ...manifest,
        label:
          manifest.id === 'velaros'
            ? 'VelarOS'
            : manifest.id === 'velar-dev'
              ? 'VelarOS-Dev'
              : manifest.label,
        description:
          manifest.id === 'openai-compatible-gateway'
            ? '连接任意 OpenAI-compatible 聚合网关或本地服务。'
            : manifest.description,
        modelSuggestions,
        defaultModel:
          manifest.id === 'openai-compatible-gateway'
            ? ''
            : modelCatalog.resolveModel(
                manifest.id,
                DefaultProviderModels[manifest.id] ?? first(modelSuggestions)
              ),
      }
    }
  )

/** Desktop 不提供任意 JS 模型适配器入口。 */
export function isDesktopModelProviderPresetSupported(
  preset: Pick<ModelProviderPreset, 'adapterKind'>
): boolean {
  return preset.adapterKind !== 'custom-js'
}

/**
 * 将 Model 内置清单与 Desktop SystemConfig 序列化的 provider script 投影为浏览器安全目录。
 * renderer 进程不创建可变的 provider 注册表。
 */
export function listDesktopModelProviderPresets(
  runtimeConfigs: readonly AgentProviderRuntimeConfig[] = []
): ModelProviderPreset[] {
  const injected = runtimeConfigs.flatMap((config) =>
    config.providerScript ? [createInjectedPreset(config.providerScript)] : []
  )
  const byProvider = new Map<ChatProviderId, ModelProviderPreset>()
  BuiltInDesktopModelProviderPresets.forEach((preset) => byProvider.set(preset.id, preset))
  injected.forEach((preset) => byProvider.set(preset.id, preset))
  return [...byProvider.values()]
}

export function getDesktopModelProviderPreset(
  provider: ChatProviderId,
  runtimeConfigs: readonly AgentProviderRuntimeConfig[] = []
): ModelProviderPreset {
  return (
    listDesktopModelProviderPresets(runtimeConfigs).find((preset) => preset.id === provider) ??
    BuiltInDesktopModelProviderPresets[0]
  )
}

export function createDesktopDefaultProviderRuntimeConfigs(
  runtimeConfigs: readonly AgentProviderRuntimeConfig[] = []
): AgentProviderRuntimeConfig[] {
  return listDesktopModelProviderPresets(runtimeConfigs).map((preset) => ({
    provider: preset.id,
    enabled: preset.enabledByDefault ?? true,
    apiKey: preset.defaultApiKey ?? '',
    baseURL: preset.defaultBaseURL,
    defaultModel: preset.defaultModel,
    providerScript: preset.providerScript,
  }))
}

export function getDesktopDefaultProviderRuntimeConfig(
  provider: ChatProviderId,
  runtimeConfigs: readonly AgentProviderRuntimeConfig[] = []
): AgentProviderRuntimeConfig {
  const preset = getDesktopModelProviderPreset(provider, runtimeConfigs)
  return (
    createDesktopDefaultProviderRuntimeConfigs(runtimeConfigs).find(
      (config) => config.provider === preset.id
    ) ?? {
      provider: preset.id,
      enabled: true,
      apiKey: preset.defaultApiKey ?? '',
      baseURL: preset.defaultBaseURL,
      defaultModel: preset.defaultModel,
      providerScript: preset.providerScript,
    }
  )
}

export function resolveDesktopProviderModel(
  provider: ChatProviderId,
  currentModel?: string,
  runtimeConfigs: readonly AgentProviderRuntimeConfig[] = []
): string {
  const preset = getDesktopModelProviderPreset(provider, runtimeConfigs)
  const requested = currentModel?.trim() ?? ''
  if (provider === 'openai-compatible-gateway')
    return requested.toLowerCase() === 'auto' ? '' : requested
  if (preset.managedByCloud && requested.startsWith('VelarOS/')) return requested
  if (preset.adapterKind !== 'provider-script')
    return modelCatalog.resolveModel(provider, currentModel)

  return requested && preset.modelSuggestions.includes(requested) ? requested : preset.defaultModel
}

export function getDesktopVisibleProviderModels(
  provider: ChatProviderId,
  models: string[],
  runtimeConfigs: readonly AgentProviderRuntimeConfig[] = []
): string[] {
  const preset = getDesktopModelProviderPreset(provider, runtimeConfigs)
  if (preset.adapterKind === 'provider-script')
    return [...new Set(models.map((model) => model.trim()).filter((model) => !isBlank(model)))]
  return modelCatalog.visibleModels(provider, models)
}

/** 辅助任务必须明确配置供应商和模型，产品入口据此决定是否启用。 */
export function isDesktopAuxiliaryModelConfigured(
  config: LooseOptional<AuxiliaryModelConfig>
): config is AuxiliaryModelConfig & { provider: ChatProviderId } {
  return Boolean(config?.provider.trim() && config.model.trim())
}
