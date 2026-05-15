import type { AgentProviderRuntimeConfig, ChatConfig, ChatProviderId } from '@velaros/core/types'

import { DevOnlyGatewayProviderEnabled } from './features'
import {
  DefaultProviderModels,
  getResolvedProviderModel,
  getSharedProviderSuggestedModels,
} from './modelCatalog'
import {
  type ModelProviderOperationalManifest,
  ModelProviderOperationalManifests,
} from './modelProviderManifest'

import '../extensions'

export type { ProviderModelResolution } from './modelCatalog'
export {
  getResolvedProviderModel,
  getVisibleProviderModels,
  resolveModelContextWindow,
  resolveProviderModelSelection,
} from './modelCatalog'
export {
  AirJellyGatewayBaseURL,
  DirectOpenAICompatibleProviderIds,
  getModelProviderIdsByAdapterKind,
  getModelProviderOperationalManifest,
  type ModelProviderAdapterKind,
  type ModelProviderOperationalManifest,
  ModelProviderOperationalManifests,
  type ModelProviderValidationKind,
  OpenRouterCompatibleProviderIds,
} from './modelProviderManifest'

export interface ChatProviderPreset extends ModelProviderOperationalManifest {
  modelSuggestions: string[]
  defaultModel: string
}

export const ModelProviderManifests: ChatProviderPreset[] = ModelProviderOperationalManifests.map(
  (manifest) => ({
    ...manifest,
    modelSuggestions: getSharedProviderSuggestedModels(manifest.id),
    defaultModel: getResolvedProviderModel(
      manifest.id,
      DefaultProviderModels[manifest.id] ?? getSharedProviderSuggestedModels(manifest.id).first
    ),
  })
)

export const ChatProviderPresets: ChatProviderPreset[] = ModelProviderManifests

const ModelProviderManifestMap = new Map(
  ModelProviderManifests.map((manifest) => [manifest.id, manifest])
)

export function getModelProviderManifest(providerId: ChatProviderId): ChatProviderPreset {
  return ModelProviderManifestMap.get(providerId) ?? ModelProviderManifests[0]
}

export function getChatProviderPreset(providerId: ChatProviderId): ChatProviderPreset {
  return getModelProviderManifest(providerId)
}

export function getChatProviderApiKeyEnv(providerId: ChatProviderId): string {
  return getChatProviderPreset(providerId).defaultApiKeyEnv ?? ''
}

export function normalizeChatBaseURLValue(baseURL: string): string {
  return baseURL.trim().endsWith('/') ? baseURL.trim().slice(0, -1) : baseURL.trim()
}

export function resolveChatBaseURL(config: Pick<ChatConfig, 'provider' | 'baseURL'>): string {
  const raw = config.baseURL.isBlank
    ? getChatProviderPreset(config.provider).defaultBaseURL
    : config.baseURL

  return normalizeChatBaseURLValue(raw)
}

const DefaultChatProviderId: ChatProviderId = DevOnlyGatewayProviderEnabled
  ? 'airjelly'
  : 'openrouter'

export const DefaultChatConfig: ChatConfig = {
  provider: DefaultChatProviderId,
  apiKey: '',
  baseURL: getChatProviderPreset(DefaultChatProviderId).defaultBaseURL,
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
  }))
}

export function getDefaultProviderRuntimeConfig(
  providerId: ChatProviderId
): AgentProviderRuntimeConfig {
  const preset = getChatProviderPreset(providerId)
  return (
    createDefaultProviderRuntimeConfigs().find((config) => config.provider === preset.id) ?? {
      provider: preset.id,
      enabled: true,
      apiKey: preset.defaultApiKey ?? '',
      baseURL: preset.defaultBaseURL,
      defaultModel: preset.defaultModel,
    }
  )
}
