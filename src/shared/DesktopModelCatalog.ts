import type { AuxiliaryModelConfig, SystemConfig } from '@velaros/ipc'

import { first, isBlank, isFalse } from '@velaros-ai/velaros/core'
import { modelCatalog } from '@velaros-ai/velaros/model/catalog'
import {
  DefaultProviderModels,
  ModelProviderOperationalManifests,
} from '@velaros-ai/velaros/model/catalog'
import type {
  AgentProviderRuntimeConfig,
  ChatProviderId,
  ListProviderModelsRequest,
  ModelProviderPreset,
  ProviderModelCatalog,
  ProviderModelCatalogEntry,
  ProviderScriptManifest,
} from '@velaros-ai/velaros/model/contracts'

import { userFacingError } from './UserFacingError'

const DesktopProviderLabels: Partial<Record<ChatProviderId, string>> = {
  velaros: 'VelarOS',
  'velar-dev': 'VelarOS-Dev',
  'openai-responses': 'Codex CLI',
  'anthropic-messages': 'Anthropic Messages',
}

export type ProviderConnection = SystemConfig['providerRuntimeConfigs'][number]

// 连接标识与名称、地址、密钥无关，改名不会破坏会话选择。只允许三种自定义协议。
const ConnectionPattern =
  /^(openai-compatible-gateway|openai-responses|anthropic-messages):[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u

export function desktopProviderProtocol(provider: ChatProviderId): ChatProviderId {
  return (ConnectionPattern.exec(provider)?.[1] as ChatProviderId | undefined) ?? provider
}

export function isDesktopGateway(provider: ChatProviderId): boolean {
  const protocol = desktopProviderProtocol(provider)
  return (
    protocol === 'openai-compatible-gateway' ||
    protocol === 'openai-responses' ||
    protocol === 'anthropic-messages'
  )
}

const UnsupportedDesktopProviderIds = new Set(['ollama', 'lmstudio', 'airjelly'])

/** 产品供应商边界同时约束内置目录、脚本注入与历史配置。 */
export function isDesktopModelProviderIdSupported(provider: string): boolean {
  return !UnsupportedDesktopProviderIds.has(provider)
}

/** 可选模型以远端目录为准，空编号、自动占位与明确不可用的模型不会进入菜单。 */
export function getDesktopAvailableProviderModels(
  catalog: ProviderModelCatalog
): ProviderModelCatalogEntry[] {
  if (catalog.source !== 'remote' || catalog.error) return []
  return catalog.models.filter(
    (model) =>
      !isBlank(model.id) && model.id.trim().toLowerCase() !== 'auto' && !isFalse(model.available)
  )
}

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
        label: DesktopProviderLabels[manifest.id] ?? manifest.label,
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

/** Desktop 的供应商目录与后台模型入口共用此边界。 */
export function isDesktopModelProviderPresetSupported(
  preset: Pick<ModelProviderPreset, 'id' | 'adapterKind'>
): boolean {
  return isDesktopModelProviderIdSupported(preset.id) && preset.adapterKind !== 'custom-js'
}

/**
 * 将 Model 内置清单与 Desktop SystemConfig 序列化的 provider script 投影为浏览器安全目录。
 * renderer 进程不创建可变的 provider 注册表。
 */
export function listDesktopModelProviderPresets(
  runtimeConfigs: readonly ProviderConnection[] = []
): ModelProviderPreset[] {
  const injected = runtimeConfigs
    .flatMap((config) =>
      config.providerScript ? [createInjectedPreset(config.providerScript)] : []
    )
    .filter(isDesktopModelProviderPresetSupported)
  const byProvider = new Map<ChatProviderId, ModelProviderPreset>()
  for (const preset of BuiltInDesktopModelProviderPresets) {
    byProvider.set(preset.id, preset)
    if (!isDesktopGateway(preset.id)) continue
    const connections = runtimeConfigs.filter(
      (row) => desktopProviderProtocol(row.provider) === preset.id
    )
    for (const [index, row] of connections.entries()) {
      const name = row.displayName?.trim() || preset.label
      const duplicate = connections.some(
        (other) => other !== row && (other.displayName?.trim() || preset.label) === name
      )
      const additional = row.provider !== preset.id
      byProvider.set(row.provider, {
        ...preset,
        id: row.provider,
        label: duplicate ? name + ' · ' + (index + 1) : name,
        defaultBaseURL: additional ? '' : preset.defaultBaseURL,
        defaultApiKeyEnv: additional ? undefined : preset.defaultApiKeyEnv,
      })
    }
  }
  injected.forEach((preset) => byProvider.set(preset.id, preset))
  return [...byProvider.values()]
}

export function getDesktopModelProviderPreset(
  provider: ChatProviderId,
  runtimeConfigs: readonly ProviderConnection[] = []
): ModelProviderPreset {
  const preset = listDesktopModelProviderPresets(runtimeConfigs).find(
    (preset) => preset.id === provider
  )
  if (!preset)
    throw userFacingError('VALIDATION', `模型供应商不在当前产品目录中：${provider}`, {
      key: 'errors.model.providerUnsupported',
    })
  return preset
}

export function createDesktopDefaultProviderRuntimeConfigs(
  runtimeConfigs: readonly ProviderConnection[] = []
): AgentProviderRuntimeConfig[] {
  return listDesktopModelProviderPresets(runtimeConfigs).map(createDefaultProviderRuntimeConfig)
}

function createDefaultProviderRuntimeConfig(
  preset: ModelProviderPreset
): AgentProviderRuntimeConfig {
  return {
    provider: preset.id,
    enabled: preset.enabledByDefault ?? true,
    apiKey: preset.defaultApiKey ?? '',
    baseURL: preset.defaultBaseURL,
    defaultModel: preset.defaultModel,
    providerScript: preset.providerScript,
  }
}

export function getDesktopDefaultProviderRuntimeConfig(
  provider: ChatProviderId,
  runtimeConfigs: readonly ProviderConnection[] = []
): AgentProviderRuntimeConfig {
  return createDefaultProviderRuntimeConfig(getDesktopModelProviderPreset(provider, runtimeConfigs))
}

/** 服务凭证只来自当前系统配置；未配置的服务使用其目录默认值。 */
export function resolveDesktopProviderRuntimeConfig(
  provider: ChatProviderId,
  runtimeConfigs: readonly ProviderConnection[]
): ProviderConnection {
  return (
    runtimeConfigs.find((entry) => entry.provider === provider) ??
    getDesktopDefaultProviderRuntimeConfig(provider, runtimeConfigs)
  )
}

/** 使用设置中已启用的供应商及凭据查询实际模型目录。 */
export function buildDesktopProviderCatalogRequests(
  providerRuntimeConfigs: readonly AgentProviderRuntimeConfig[]
): ListProviderModelsRequest[] {
  return listDesktopModelProviderPresets(providerRuntimeConfigs).flatMap((preset) => {
    if (preset.managedByCloud) return []
    const runtime = resolveDesktopProviderRuntimeConfig(preset.id, providerRuntimeConfigs)
    const apiKey = (runtime.apiKey || preset.defaultApiKey || '').trim()
    const baseURL = (runtime.baseURL || preset.defaultBaseURL).trim()
    if (!runtime.enabled || (!preset.apiKeyOptional && isBlank(apiKey)) || isBlank(baseURL))
      return []
    return [
      {
        provider: preset.id,
        apiKey,
        baseURL,
        defaultModel: runtime.defaultModel,
        purpose: 'chat',
        adapter: runtime.adapter,
      },
    ]
  })
}

export function resolveDesktopProviderModel(
  provider: ChatProviderId,
  currentModel?: string,
  runtimeConfigs: readonly ProviderConnection[] = []
): string {
  const preset = getDesktopModelProviderPreset(provider, runtimeConfigs)
  const requested = currentModel?.trim() ?? ''
  if (desktopProviderProtocol(provider) === 'openai-compatible-gateway')
    return requested.toLowerCase() === 'auto' ? '' : requested
  if (preset.managedByCloud && requested.startsWith('VelarOS/')) return requested
  if (preset.adapterKind !== 'provider-script')
    return modelCatalog.resolveModel(desktopProviderProtocol(provider), currentModel)

  return requested && preset.modelSuggestions.includes(requested) ? requested : preset.defaultModel
}

/** 供应商和模型均指定时启用配置文件覆盖；缺省使用当前聊天模型。 */
export function isDesktopAuxiliaryModelConfigured(
  config: LooseOptional<AuxiliaryModelConfig>
): config is AuxiliaryModelConfig & { provider: ChatProviderId } {
  return Boolean(config?.provider.trim() && config.model.trim())
}
