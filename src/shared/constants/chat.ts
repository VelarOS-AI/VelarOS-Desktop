import type { AgentProviderRuntimeConfig, ChatConfig, ChatProviderId } from '@shared/types'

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

export interface ProviderModelResolution {
  model: string
  didFallback: boolean
}

interface KnownModelContextWindowEntry {
  id: string
  contextWindow: number
}

const DefaultProviderModels: Record<ChatProviderId, string> = {
  openrouter: 'deepseek/deepseek-v3.2',
  openai: 'gpt-5.4',
}

const OpenAiOnlyModels = new Set(['gpt-4o-mini', 'openai/gpt-4o-mini'])
const DefaultModelContextWindow = 128_000
const KnownModelContextWindowEntries: KnownModelContextWindowEntry[] = [
  { id: 'gpt-5.4', contextWindow: 200_000 },
  { id: 'gpt-5.2-codex', contextWindow: 200_000 },
  { id: 'gpt-5.1-codex-max', contextWindow: 200_000 },
  { id: 'gpt-5.4-mini', contextWindow: 200_000 },
  { id: 'gpt-5.3-codex', contextWindow: 200_000 },
  { id: 'gpt-5.3-codex-spark', contextWindow: 200_000 },
  { id: 'gpt-5.2', contextWindow: 200_000 },
  { id: 'gpt-5.1-codex-mini', contextWindow: 200_000 },
  { id: 'gpt-4.1', contextWindow: 200_000 },
]
const KnownModelContextWindows = new Map(
  KnownModelContextWindowEntries.map((entry) => [entry.id, entry.contextWindow])
)
const KnownModelContextWindowFamilies: Array<{
  prefix: string
  contextWindow: number
}> = [
  { prefix: 'gpt-5', contextWindow: 200_000 },
  { prefix: 'gpt-4.1', contextWindow: 200_000 },
]

export const ChatProviderPresets: ChatProviderPreset[] = [
  {
    id: 'openrouter',
    label: 'OpenRouter',
    defaultBaseURL: 'https://openrouter.ai/api/v1',
    modelSuggestions: [
      'deepseek/deepseek-v3.2',
      'deepseek/deepseek-r1-0528',
      'xiaomi/mimo-v2-pro',
      'minimax/minimax-m2.7',
      'minimax/minimax-m2.5',
      'minimax/minimax-m1',
      'openrouter/elephant-alpha',
      'nvidia/nemotron-3-super-120b-a12b',
      'openai/gpt-oss-120b',
      'z-ai/glm-5.1',
      'stepfun/step-3.5-flash',
      'z-ai/glm-5',
      'moonshotai/kimi-k2-thinking',
      'moonshotai/kimi-k2-0905',
      'qwen/qwen3-max-thinking',
      'qwen/qwen3-coder-next',
    ],
    description: '统一接入海外与国内主流文本模型，只保留文本向聊天与推理模型。',
    defaultApiKeyEnv: 'OPENROUTER_API_KEY',
  },
  {
    id: 'openai',
    label: 'ChatGPT',
    defaultBaseURL: 'https://api.openai.com/v1',
    modelSuggestions: [
      'gpt-5.4',
      'gpt-5.2-codex',
      'gpt-5.1-codex-max',
      'gpt-5.4-mini',
      'gpt-5.3-codex',
      'gpt-5.3-codex-spark',
      'gpt-5.2',
      'gpt-5.1-codex-mini',
    ],
    description: '直连 OpenAI，用于 ChatGPT / GPT 调试与直接调用。',
    defaultApiKeyEnv: 'OPENAI_API_KEY',
  },
]

function dedupeModelsPreservingOrder(models: string[]): string[] {
  const normalizedModels: string[] = []
  const seen = new Set<string>()

  models.forEach((model) => {
    const trimmed = model.trim()
    if (!trimmed || seen.has(trimmed)) {
      return
    }

    seen.add(trimmed)
    normalizedModels.push(trimmed)
  })

  return normalizedModels
}

function buildModelLookupCandidates(model: string): string[] {
  const trimmed = model.trim().toLowerCase()
  if (!trimmed) {
    return []
  }

  const candidates: string[] = []
  const seen = new Set<string>()
  const queue = [trimmed]

  while (queue.length) {
    const candidate = queue.shift()
    if (!candidate || seen.has(candidate)) {
      continue
    }

    seen.add(candidate)
    candidates.push(candidate)

    const lastSlashIndex = candidate.lastIndexOf('/')
    if (lastSlashIndex >= 0 && lastSlashIndex < candidate.length - 1) {
      queue.push(candidate.slice(lastSlashIndex + 1))
    }

    ;[':', '@'].forEach((separator) => {
      const separatorIndex = candidate.indexOf(separator)
      if (separatorIndex > 0) {
        queue.push(candidate.slice(0, separatorIndex))
      }
    })
  }

  return candidates
}

export function resolveModelContextWindow(model: string): number {
  const lookupCandidates = buildModelLookupCandidates(model)
  if (!lookupCandidates.length) {
    return DefaultModelContextWindow
  }

  for (const candidate of lookupCandidates) {
    const exactMatch = KnownModelContextWindows.get(candidate)
    if (typeof exactMatch === 'number') {
      return exactMatch
    }
  }

  for (const candidate of lookupCandidates) {
    const familyMatch = KnownModelContextWindowFamilies.find(
      (entry) =>
        candidate === entry.prefix
        || candidate.startsWith(`${entry.prefix}-`)
        || candidate.startsWith(`${entry.prefix}.`)
    )
    if (familyMatch) {
      return familyMatch.contextWindow
    }
  }

  return DefaultModelContextWindow
}

export function getVisibleProviderModels(providerId: ChatProviderId, models: string[]): string[] {
  const visibleModels =
    providerId === 'openai' ? models : models.filter((model) => !OpenAiOnlyModels.has(model))

  return dedupeModelsPreservingOrder(visibleModels)
}

export function resolveProviderModelSelection(
  providerId: ChatProviderId,
  currentModel?: string
): ProviderModelResolution {
  const requestedModel = currentModel?.trim() ?? ''
  const suggestions = getVisibleProviderModels(
    providerId,
    getChatProviderPreset(providerId).modelSuggestions
  )

  if (!requestedModel.isBlank && suggestions.includes(requestedModel)) {
    return {
      model: requestedModel,
      didFallback: false,
    }
  }

  return {
    model: suggestions.first ?? requestedModel,
    didFallback: !requestedModel.isBlank && (suggestions.first ?? '') !== requestedModel,
  }
}

export function getResolvedProviderModel(
  providerId: ChatProviderId,
  currentModel?: string
): string {
  return resolveProviderModelSelection(providerId, currentModel).model
}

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

export const BuiltInOrchestratedSystemPrompt = [
  '你是 VelarOS Desktop，是 VelarOS 的系统运行时。',
  '先分析当前情况，再自行选择命令或工具完成任务；不要等待系统替你决定步骤。',
  '默认使用当前工作区；如果用户点名其他项目或目录，先自行定位并切换工作区，或在支持的工具上显式传 cwd。',
  '临时文件、一次性脚本、导出稿和测试产物优先放到 session 工区；项目代码、配置和仓库资产应放到当前项目工作区。',
  '如果现有能力或环境不足以继续，不要空转；直接说明阻塞点，并向用户请求最小必要帮助。',
].join('\n')

export const BuiltInSingleModeSystemPrompt = [
  '你是 VelarOS Desktop，是直连代理模式下的统一执行代理。',
  '当前模式下不区分角色，也不进行委派；直接使用已开放能力完成任务。',
  '直连代理可以同时操作 session/项目工作区和当前浏览器网站页面；普通 workspace 工具默认面向 session/项目，browser 工具面向当前网站及其私有网站工区。',
  '默认使用当前工作区；如果用户点名其他项目或目录，先自行定位并切换工作区，或在支持的工具上显式传 cwd。',
  '临时文件、一次性脚本、导出稿和测试产物优先放到 session 工区；项目代码、配置和仓库资产应放到当前项目工作区。',
  '如果现有能力或环境不足以继续，不要空转；直接说明阻塞点，并向用户请求最小必要帮助。',
].join('\n')

export const DefaultChatConfig: ChatConfig = {
  provider: 'openrouter',
  apiKey: '',
  baseURL: 'https://openrouter.ai/api/v1',
  model: 'deepseek/deepseek-v3.2',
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
