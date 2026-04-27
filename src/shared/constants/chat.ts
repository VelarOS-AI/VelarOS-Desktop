import type { AgentProviderRuntimeConfig, ChatConfig, ChatProviderId } from '@shared/types'
import {
  DefaultProviderModels,
  getResolvedProviderModel,
  getSharedProviderSuggestedModels,
} from './modelCatalog'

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
  apiKeyOptional?: boolean
  compatibilityNote?: string
}

export const ChatProviderPresets: ChatProviderPreset[] = [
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
]

export function getChatProviderPreset(providerId: ChatProviderId): ChatProviderPreset {
  return ChatProviderPresets.find((preset) => preset.id === providerId) ?? ChatProviderPresets[0]
}

export function getChatProviderApiKeyEnv(providerId: ChatProviderId): string {
  return getChatProviderPreset(providerId).defaultApiKeyEnv ?? ''
}

export function resolveChatBaseURL(config: Pick<ChatConfig, 'provider' | 'baseURL'>): string {
  const raw = config.baseURL.isBlank
    ? getChatProviderPreset(config.provider).defaultBaseURL
    : config.baseURL

  return raw.endsWith('/') ? raw.slice(0, -1) : raw
}

const DefaultChatProviderId: ChatProviderId = 'openrouter'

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
    enabled: true,
    apiKey: '',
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
  return (
    createDefaultProviderRuntimeConfigs().find((config) => config.provider === providerId) ?? {
      provider: providerId,
      enabled: true,
      apiKey: '',
      baseURL: getChatProviderPreset(providerId).defaultBaseURL,
      defaultModel: getResolvedProviderModel(
        providerId,
        DefaultProviderModels[providerId] ??
          getChatProviderPreset(providerId).modelSuggestions.first
      ),
    }
  )
}
