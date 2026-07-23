import type {
  AgentProviderRuntimeConfig,
  ChatConfig,
  ChatProviderId,
  ProviderScriptManifest,
} from '@velaros/core/types'

import { first } from '../utils/array.js'
import { isBlank } from '../utils/string.js'

import {
  DefaultProviderModels,
  getResolvedProviderModel,
  getSharedProviderSuggestedModels,
  replaceProviderScriptCatalogs,
} from './modelCatalog'
import {
  type ModelProviderOperationalManifest,
  ModelProviderOperationalManifests,
  replaceProviderScriptOperationalManifests,
} from './modelProviderManifest'

export type { ProviderModelResolution } from './modelCatalog'
export {
  getResolvedProviderModel,
  getVisibleProviderModels,
  resolveModelContextWindow,
  resolveProviderModelContextWindow,
  resolveProviderModelSelection,
} from './modelCatalog'
export {
  DirectOpenAICompatibleProviderIds,
  getModelProviderIdsByAdapterKind,
  getModelProviderOperationalManifest,
  type ModelProviderAdapterKind,
  type ModelProviderOperationalManifest,
  ModelProviderOperationalManifests,
  type ModelProviderValidationKind,
  OpenAICompatibleGatewayDefaultBaseURL,
  OpenRouterCompatibleProviderIds,
} from './modelProviderManifest'

export interface ChatProviderPreset extends ModelProviderOperationalManifest {
  modelSuggestions: string[]
  defaultModel: string
}

function createModelProviderManifests(): ChatProviderPreset[] {
  return ModelProviderOperationalManifests.map((manifest) => ({
    ...manifest,
    modelSuggestions: getSharedProviderSuggestedModels(manifest.id),
    defaultModel: getResolvedProviderModel(
      manifest.id,
      DefaultProviderModels[manifest.id] ?? first(getSharedProviderSuggestedModels(manifest.id))
    ),
  }))
}

export const ModelProviderManifests: ChatProviderPreset[] = createModelProviderManifests()

export const ChatProviderPresets: ChatProviderPreset[] = ModelProviderManifests

const ModelProviderManifestMap = new Map(
  ModelProviderManifests.map((manifest) => [manifest.id, manifest])
)

/** 注册当前进程已加载的 provider scripts；未注入的 provider 不进入任何产品配置。 */
export function registerProviderScriptManifests(
  manifests: readonly ProviderScriptManifest[]
): void {
  replaceProviderScriptCatalogs(manifests)
  replaceProviderScriptOperationalManifests(manifests)
  const next = createModelProviderManifests()
  ModelProviderManifests.splice(0, ModelProviderManifests.length, ...next)
  ModelProviderManifestMap.clear()
  ModelProviderManifests.forEach((manifest) => {
    ModelProviderManifestMap.set(manifest.id, manifest)
  })
}

export function getModelProviderManifest(providerId: ChatProviderId): ChatProviderPreset {
  return ModelProviderManifestMap.get(providerId) ?? ModelProviderManifests[0]
}

export function getProviderModelLabel(providerId: ChatProviderId, model: string): string {
  return (
    getModelProviderManifest(providerId).providerScript?.models.find((entry) => entry.id === model)
      ?.label ?? model
  )
}

export function getChatProviderApiKeyEnv(providerId: ChatProviderId): string {
  return getModelProviderManifest(providerId).defaultApiKeyEnv ?? ''
}

export function normalizeChatBaseURLValue(baseURL: string): string {
  return baseURL.trim().endsWith('/') ? baseURL.trim().slice(0, -1) : baseURL.trim()
}

export function resolveChatBaseURL(config: Pick<ChatConfig, 'provider' | 'baseURL'>): string {
  const raw = isBlank(config.baseURL)
    ? getModelProviderManifest(config.provider).defaultBaseURL
    : config.baseURL

  return normalizeChatBaseURLValue(raw)
}

const DefaultChatProviderId: ChatProviderId = 'velar'

export const DefaultChatConfig: ChatConfig = {
  provider: DefaultChatProviderId,
  apiKey: '',
  baseURL: getModelProviderManifest(DefaultChatProviderId).defaultBaseURL,
  model: DefaultProviderModels[DefaultChatProviderId],
  systemPromptAppend: '',
}

export function createDefaultProviderRuntimeConfigs(): AgentProviderRuntimeConfig[] {
  return ChatProviderPresets.map((preset) => ({
    provider: preset.id,
    enabled: preset.enabledByDefault ?? true,
    apiKey: preset.defaultApiKey ?? '',
    baseURL: preset.defaultBaseURL,
    defaultModel: preset.defaultModel,
    providerScript: preset.providerScript,
  }))
}

export function getDefaultProviderRuntimeConfig(
  providerId: ChatProviderId
): AgentProviderRuntimeConfig {
  const preset = getModelProviderManifest(providerId)
  return (
    createDefaultProviderRuntimeConfigs().find((config) => config.provider === preset.id) ?? {
      provider: preset.id,
      enabled: true,
      apiKey: preset.defaultApiKey ?? '',
      baseURL: preset.defaultBaseURL,
      defaultModel: preset.defaultModel,
      providerScript: preset.providerScript,
    }
  )
}
