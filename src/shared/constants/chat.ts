import type { AgentProviderRuntimeConfig, ChatConfig, ChatProviderId } from '@shared/types'
import {
  DefaultProviderModels,
  getResolvedProviderModel,
  getSharedProviderSuggestedModels,
} from './modelCatalog'
import { DevOnlyGatewayProviderEnabled } from './features'

export {
  getResolvedProviderModel,
  getVisibleProviderModels,
  resolveModelContextWindow,
  resolveProviderModelSelection,
} from './modelCatalog'
export type { ProviderModelResolution } from './modelCatalog'

export interface ChatProviderPreset {
  id: ChatProviderId
  label: string
  defaultBaseURL: string
  modelSuggestions: string[]
  description: string
  defaultApiKeyEnv?: string
  defaultApiKey?: string
  apiKeyOptional?: boolean
  compatibilityNote?: string
  enabledByDefault?: boolean
}

export const AirJellyGatewayBaseURL = 'https://airjelly-server-production.up.railway.app'

const LegacyAirJellyBaseURLs = new Set(['http://127.0.0.1:39391/v1', 'http://localhost:39391/v1'])

const BaseChatProviderPresets: ChatProviderPreset[] = [
  {
    id: 'openrouter',
    label: 'OpenRouter',
    defaultBaseURL: 'https://openrouter.ai/api/v1',
    modelSuggestions: getSharedProviderSuggestedModels('openrouter'),
    description: '统一接入海外与国内主流文本模型，只保留文本向聊天与推理模型。',
    defaultApiKeyEnv: 'OPENROUTER_API_KEY',
  },
  {
    id: 'openai',
    label: 'ChatGPT',
    defaultBaseURL: 'https://api.openai.com/v1',
    modelSuggestions: getSharedProviderSuggestedModels('openai'),
    description: '直连 OpenAI，用于 ChatGPT / GPT 调试与直接调用。',
    defaultApiKeyEnv: 'OPENAI_API_KEY',
  },
  {
    id: 'deepseek',
    label: 'DeepSeek',
    defaultBaseURL: 'https://api.deepseek.com',
    modelSuggestions: getSharedProviderSuggestedModels('deepseek'),
    description: '直连 DeepSeek 官方 API，使用 OpenAI 兼容聊天接口。',
    defaultApiKeyEnv: 'DEEPSEEK_API_KEY',
    compatibilityNote: 'DeepSeek 官方 API 当前不提供 embedding；记忆和知识库向量不可用时会回退文本检索。',
  },
]

export const ChatProviderPresets: ChatProviderPreset[] = [
  ...BaseChatProviderPresets,
  ...(DevOnlyGatewayProviderEnabled
    ? [
        {
          id: 'airjelly',
          label: 'AirJelly',
          defaultBaseURL: AirJellyGatewayBaseURL,
          modelSuggestions: getSharedProviderSuggestedModels('airjelly'),
          description:
            '通过 AirJelly 线上 Gateway 使用 AirJelly 授权和额度，模型由服务端自动选择。',
          defaultApiKey: 'airjelly-dev',
          apiKeyOptional: true,
          enabledByDefault: true,
        } satisfies ChatProviderPreset,
      ]
    : []),
]

export function getChatProviderPreset(providerId: ChatProviderId): ChatProviderPreset {
  return ChatProviderPresets.find((preset) => preset.id === providerId) ?? ChatProviderPresets[0]
}

export function getChatProviderApiKeyEnv(providerId: ChatProviderId): string {
  return getChatProviderPreset(providerId).defaultApiKeyEnv ?? ''
}

export function normalizeChatBaseURLValue(baseURL: string): string {
  return baseURL.trim().endsWith('/') ? baseURL.trim().slice(0, -1) : baseURL.trim()
}

export function isLegacyAirJellyBaseURL(baseURL: string): boolean {
  return LegacyAirJellyBaseURLs.has(normalizeChatBaseURLValue(baseURL))
}

export function resolveChatBaseURL(config: Pick<ChatConfig, 'provider' | 'baseURL'>): string {
  const raw = config.baseURL.isBlank
    ? getChatProviderPreset(config.provider).defaultBaseURL
    : config.baseURL

  const normalized = normalizeChatBaseURLValue(raw)
  if (
    DevOnlyGatewayProviderEnabled &&
    config.provider === 'airjelly' &&
    isLegacyAirJellyBaseURL(normalized)
  ) {
    return AirJellyGatewayBaseURL
  }

  return normalized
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
    defaultModel: getResolvedProviderModel(
      preset.id,
      DefaultProviderModels[preset.id] ?? preset.modelSuggestions.first
    ),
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
      defaultModel: getResolvedProviderModel(
        preset.id,
        DefaultProviderModels[preset.id] ?? preset.modelSuggestions.first
      ),
    }
  )
}
