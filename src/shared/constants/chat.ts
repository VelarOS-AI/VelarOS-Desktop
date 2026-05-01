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
    id: 'anthropic',
    label: 'Claude',
    defaultBaseURL: 'https://api.anthropic.com/v1',
    modelSuggestions: getSharedProviderSuggestedModels('anthropic'),
    description: '直连 Anthropic Claude 官方 API，使用 Messages 接口。',
    defaultApiKeyEnv: 'ANTHROPIC_API_KEY',
    compatibilityNote:
      'Claude 官方 API 当前不提供 OpenAI 风格 embedding；记忆和知识库向量不可用时会回退文本检索。',
  },
  {
    id: 'google',
    label: 'Gemini',
    defaultBaseURL: 'https://generativelanguage.googleapis.com/v1beta',
    modelSuggestions: getSharedProviderSuggestedModels('google'),
    description: '直连 Google Gemini API，支持 Gemini Pro / Flash 系列模型。',
    defaultApiKeyEnv: 'GEMINI_API_KEY',
    compatibilityNote:
      'Gemini embedding 与 OpenAI 响应格式不同；记忆和知识库向量不可用时会回退文本检索。',
  },
  {
    id: 'deepseek',
    label: 'DeepSeek',
    defaultBaseURL: 'https://api.deepseek.com',
    modelSuggestions: getSharedProviderSuggestedModels('deepseek'),
    description: '直连 DeepSeek 官方 API，使用 OpenAI 兼容聊天接口。',
    defaultApiKeyEnv: 'DEEPSEEK_API_KEY',
    compatibilityNote:
      'DeepSeek 官方 API 当前不提供 embedding；记忆和知识库向量不可用时会回退文本检索。',
  },
  {
    id: 'xai',
    label: 'xAI',
    defaultBaseURL: 'https://api.x.ai/v1',
    modelSuggestions: getSharedProviderSuggestedModels('xai'),
    description: '直连 xAI 官方 OpenAI-compatible API，使用 Grok 系列模型。',
    defaultApiKeyEnv: 'XAI_API_KEY',
  },
  {
    id: 'qwen',
    label: 'Qwen',
    defaultBaseURL: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    modelSuggestions: getSharedProviderSuggestedModels('qwen'),
    description: '直连阿里云百炼 / DashScope OpenAI 兼容接口，使用 Qwen 系列模型。',
    defaultApiKeyEnv: 'DASHSCOPE_API_KEY',
  },
  {
    id: 'moonshot',
    label: 'Kimi',
    defaultBaseURL: 'https://api.moonshot.ai/v1',
    modelSuggestions: getSharedProviderSuggestedModels('moonshot'),
    description: '直连 Moonshot / Kimi OpenAI 兼容接口。',
    defaultApiKeyEnv: 'MOONSHOT_API_KEY',
  },
  {
    id: 'zhipu',
    label: 'GLM',
    defaultBaseURL: 'https://open.bigmodel.cn/api/paas/v4',
    modelSuggestions: getSharedProviderSuggestedModels('zhipu'),
    description: '直连智谱 BigModel OpenAI 兼容接口，使用 GLM 系列模型。',
    defaultApiKeyEnv: 'ZHIPUAI_API_KEY',
  },
  {
    id: 'mistral',
    label: 'Mistral',
    defaultBaseURL: 'https://api.mistral.ai/v1',
    modelSuggestions: getSharedProviderSuggestedModels('mistral'),
    description: '直连 Mistral La Plateforme API。',
    defaultApiKeyEnv: 'MISTRAL_API_KEY',
  },
  {
    id: 'minimax',
    label: 'MiniMax',
    defaultBaseURL: 'https://api.minimax.io/v1',
    modelSuggestions: getSharedProviderSuggestedModels('minimax'),
    description: '直连 MiniMax OpenAI-compatible API，使用 M 系列模型。',
    defaultApiKeyEnv: 'MINIMAX_API_KEY',
  },
  {
    id: 'groq',
    label: 'Groq',
    defaultBaseURL: 'https://api.groq.com/openai/v1',
    modelSuggestions: getSharedProviderSuggestedModels('groq'),
    description: '直连 Groq OpenAI-compatible API，适合低延迟开源模型推理。',
    defaultApiKeyEnv: 'GROQ_API_KEY',
  },
  {
    id: 'volcengine',
    label: 'Doubao',
    defaultBaseURL: 'https://ark.cn-beijing.volces.com/api/v3',
    modelSuggestions: getSharedProviderSuggestedModels('volcengine'),
    description: '直连火山方舟 OpenAI-compatible API，使用豆包系列模型或方舟 endpoint。',
    defaultApiKeyEnv: 'ARK_API_KEY',
  },
  {
    id: 'ollama',
    label: 'Ollama',
    defaultBaseURL: 'http://localhost:11434/v1',
    modelSuggestions: getSharedProviderSuggestedModels('ollama'),
    description: '连接本机 Ollama OpenAI-compatible 服务。',
    defaultApiKey: 'ollama',
    apiKeyOptional: true,
  },
  {
    id: 'lmstudio',
    label: 'LM Studio',
    defaultBaseURL: 'http://localhost:1234/v1',
    modelSuggestions: getSharedProviderSuggestedModels('lmstudio'),
    description: '连接本机 LM Studio OpenAI-compatible 服务。',
    defaultApiKey: 'lmstudio',
    apiKeyOptional: true,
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
