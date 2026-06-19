import type {
  AppLocale,
  ChatContextUsageAccountingConfidence,
  ChatContextUsageAccountingSource,
  ChatMessage,
  ChatProviderId,
  StreamUsageTelemetryPayload,
} from '@velaros/core/types'
import { estimateContextUsage } from '@velaros/core/utils/contextUsage'

import type { ChatTurnContextSnapshot } from '@hooks/chat'

interface ModelTokenPrice {
  inputUsdPerMillion: number
  outputUsdPerMillion: number
}

export interface ResolvedCostModel {
  provider: ChatProviderId
  model: string
}

export interface MessageCostEstimate {
  usd: number
  inputTokens: number
  outputTokens: number
}

export interface SessionCostEstimate extends MessageCostEstimate {
  turnCount: number
  isRuntimeBacked: boolean
  usageSource: ChatContextUsageAccountingSource
  confidence: ChatContextUsageAccountingConfidence
}

const CnyPerUsdEstimate = 6.83

const DeepSeekV4FlashPrice = {
  inputUsdPerMillion: 0.14,
  outputUsdPerMillion: 0.28,
} satisfies ModelTokenPrice

const ExactModelPrices: Record<string, ModelTokenPrice> = {
  'openrouter/free': { inputUsdPerMillion: 0, outputUsdPerMillion: 0 },

  'anthropic/claude-sonnet-latest': { inputUsdPerMillion: 3, outputUsdPerMillion: 15 },
  'anthropic/claude-opus-latest': { inputUsdPerMillion: 5, outputUsdPerMillion: 25 },
  'anthropic/claude-haiku-latest': { inputUsdPerMillion: 1, outputUsdPerMillion: 5 },
  'anthropic/claude-opus-4.7': { inputUsdPerMillion: 5, outputUsdPerMillion: 25 },
  'anthropic/claude-opus-4.6': { inputUsdPerMillion: 5, outputUsdPerMillion: 25 },
  'anthropic/claude-opus-4.6-fast': { inputUsdPerMillion: 30, outputUsdPerMillion: 150 },
  'anthropic/claude-sonnet-4.6': { inputUsdPerMillion: 3, outputUsdPerMillion: 15 },
  'anthropic/claude-opus-4.5': { inputUsdPerMillion: 5, outputUsdPerMillion: 25 },
  'anthropic/claude-sonnet-4.5': { inputUsdPerMillion: 3, outputUsdPerMillion: 15 },

  'openai/gpt-latest': { inputUsdPerMillion: 5, outputUsdPerMillion: 30 },
  'openai/gpt-mini-latest': { inputUsdPerMillion: 0.75, outputUsdPerMillion: 4.5 },
  'openai/gpt-5.5-pro': { inputUsdPerMillion: 30, outputUsdPerMillion: 180 },
  'openai/gpt-5.5': { inputUsdPerMillion: 5, outputUsdPerMillion: 30 },
  'openai/gpt-5.4-pro': { inputUsdPerMillion: 30, outputUsdPerMillion: 180 },
  'openai/gpt-5.4': { inputUsdPerMillion: 2.5, outputUsdPerMillion: 15 },
  'openai/gpt-5.4-mini': { inputUsdPerMillion: 0.75, outputUsdPerMillion: 4.5 },
  'openai/gpt-5.3-codex': { inputUsdPerMillion: 1.75, outputUsdPerMillion: 14 },
  'openai/gpt-5.3-chat': { inputUsdPerMillion: 1.75, outputUsdPerMillion: 14 },
  'openai/gpt-5.2-codex': { inputUsdPerMillion: 1.75, outputUsdPerMillion: 14 },
  'openai/gpt-5.1-codex-max': { inputUsdPerMillion: 1.25, outputUsdPerMillion: 10 },
  'openai/gpt-5.2': { inputUsdPerMillion: 1.75, outputUsdPerMillion: 14 },
  'openai/gpt-5.1-codex-mini': { inputUsdPerMillion: 0.25, outputUsdPerMillion: 2 },
  'openai/gpt-4o-mini': { inputUsdPerMillion: 0.15, outputUsdPerMillion: 0.6 },
  'openai/o3-pro': { inputUsdPerMillion: 20, outputUsdPerMillion: 80 },
  'openai/o3': { inputUsdPerMillion: 2, outputUsdPerMillion: 8 },
  'openai/o4-mini-high': { inputUsdPerMillion: 1.1, outputUsdPerMillion: 4.4 },

  'google/gemini-pro-latest': { inputUsdPerMillion: 2, outputUsdPerMillion: 12 },
  'google/gemini-flash-latest': { inputUsdPerMillion: 0.5, outputUsdPerMillion: 3 },
  'google/gemini-3.1-pro-preview': { inputUsdPerMillion: 2, outputUsdPerMillion: 12 },
  'google/gemini-3.1-pro-preview-customtools': {
    inputUsdPerMillion: 2,
    outputUsdPerMillion: 12,
  },
  'google/gemini-3.1-flash-lite-preview': {
    inputUsdPerMillion: 0.25,
    outputUsdPerMillion: 1.5,
  },
  'google/gemini-3-flash-preview': { inputUsdPerMillion: 0.5, outputUsdPerMillion: 3 },
  'google/gemini-2.5-pro': { inputUsdPerMillion: 1.25, outputUsdPerMillion: 10 },
  'google/gemini-2.5-flash': { inputUsdPerMillion: 0.3, outputUsdPerMillion: 2.5 },

  'deepseek/deepseek-v4-pro': { inputUsdPerMillion: 0.435, outputUsdPerMillion: 0.87 },
  'deepseek/deepseek-v4-flash': DeepSeekV4FlashPrice,
  'deepseek/deepseek-v3.2-speciale': {
    inputUsdPerMillion: 0.4,
    outputUsdPerMillion: 1.2,
  },
  'deepseek/deepseek-v3.2': { inputUsdPerMillion: 0.252, outputUsdPerMillion: 0.378 },
  'deepseek/deepseek-r1-0528': { inputUsdPerMillion: 0.5, outputUsdPerMillion: 2.15 },
  'deepseek/deepseek-r1': { inputUsdPerMillion: 0.7, outputUsdPerMillion: 2.5 },
  'deepseek-v4-pro': { inputUsdPerMillion: 0.435, outputUsdPerMillion: 0.87 },
  'deepseek-v4-flash': DeepSeekV4FlashPrice,
  'deepseek-chat': DeepSeekV4FlashPrice,
  'deepseek-reasoner': DeepSeekV4FlashPrice,

  'x-ai/grok-4.20-multi-agent': { inputUsdPerMillion: 2, outputUsdPerMillion: 6 },
  'x-ai/grok-4.20': { inputUsdPerMillion: 2, outputUsdPerMillion: 6 },
  'x-ai/grok-4.1-fast': { inputUsdPerMillion: 0.2, outputUsdPerMillion: 0.5 },
  'x-ai/grok-code-fast-1': { inputUsdPerMillion: 0.2, outputUsdPerMillion: 1.5 },
  'x-ai/grok-4': { inputUsdPerMillion: 3, outputUsdPerMillion: 15 },

  'qwen/qwen3.6-max-preview': { inputUsdPerMillion: 1.04, outputUsdPerMillion: 6.24 },
  'qwen/qwen3.6-plus': { inputUsdPerMillion: 0.325, outputUsdPerMillion: 1.95 },
  'qwen/qwen3.5-plus-20260420': { inputUsdPerMillion: 0.4, outputUsdPerMillion: 2.4 },
  'qwen/qwen3-max-thinking': { inputUsdPerMillion: 0.78, outputUsdPerMillion: 3.9 },
  'qwen/qwen3-coder-next': { inputUsdPerMillion: 0.14, outputUsdPerMillion: 0.8 },
  'qwen/qwen3.6-flash': { inputUsdPerMillion: 0.25, outputUsdPerMillion: 1.5 },

  'moonshotai/kimi-latest': { inputUsdPerMillion: 0.74, outputUsdPerMillion: 3.49 },
  'moonshotai/kimi-k2.6': { inputUsdPerMillion: 0.74, outputUsdPerMillion: 3.49 },
  'moonshotai/kimi-k2.5': { inputUsdPerMillion: 0.44, outputUsdPerMillion: 2 },
  'moonshotai/kimi-k2-thinking': { inputUsdPerMillion: 0.6, outputUsdPerMillion: 2.5 },

  'z-ai/glm-5.1': { inputUsdPerMillion: 1.05, outputUsdPerMillion: 3.5 },
  'z-ai/glm-5-turbo': { inputUsdPerMillion: 1.2, outputUsdPerMillion: 4 },
  'z-ai/glm-5': { inputUsdPerMillion: 0.6, outputUsdPerMillion: 2.08 },
  'z-ai/glm-4.6': { inputUsdPerMillion: 0.39, outputUsdPerMillion: 1.9 },

  'mistralai/mistral-large-2512': { inputUsdPerMillion: 0.5, outputUsdPerMillion: 1.5 },
  'mistralai/mistral-medium-3.1': { inputUsdPerMillion: 0.4, outputUsdPerMillion: 2 },
  'mistralai/codestral-2508': { inputUsdPerMillion: 0.3, outputUsdPerMillion: 0.9 },
  'mistralai/devstral-2512': { inputUsdPerMillion: 0.4, outputUsdPerMillion: 2 },
  'mistralai/mistral-small-2603': { inputUsdPerMillion: 0.15, outputUsdPerMillion: 0.6 },

  'meta-llama/llama-4-maverick': { inputUsdPerMillion: 0.15, outputUsdPerMillion: 0.6 },
  'meta-llama/llama-4-scout': { inputUsdPerMillion: 0.08, outputUsdPerMillion: 0.3 },
  'meta-llama/llama-3.3-70b-instruct': {
    inputUsdPerMillion: 0.1,
    outputUsdPerMillion: 0.32,
  },

  'minimax/minimax-m2.7': { inputUsdPerMillion: 0.3, outputUsdPerMillion: 1.2 },
  'minimax/minimax-m2.5': { inputUsdPerMillion: 0.15, outputUsdPerMillion: 1.15 },
  'minimax/minimax-m1': { inputUsdPerMillion: 0.4, outputUsdPerMillion: 2.2 },

  'perplexity/sonar-pro-search': { inputUsdPerMillion: 3, outputUsdPerMillion: 15 },
  'perplexity/sonar-reasoning-pro': { inputUsdPerMillion: 2, outputUsdPerMillion: 8 },
  'perplexity/sonar-deep-research': { inputUsdPerMillion: 2, outputUsdPerMillion: 8 },

  'amazon/nova-premier-v1': { inputUsdPerMillion: 2.5, outputUsdPerMillion: 12.5 },
  'amazon/nova-pro-v1': { inputUsdPerMillion: 0.8, outputUsdPerMillion: 3.2 },
  'amazon/nova-2-lite-v1': { inputUsdPerMillion: 0.3, outputUsdPerMillion: 2.5 },
  'cohere/command-a': { inputUsdPerMillion: 2.5, outputUsdPerMillion: 10 },
  'ai21/jamba-large-1.7': { inputUsdPerMillion: 2, outputUsdPerMillion: 8 },
}

const ProviderModelPricePrefixes: Partial<Record<ChatProviderId, string>> = {
  openai: 'openai',
  anthropic: 'anthropic',
  google: 'google',
  deepseek: 'deepseek',
  xai: 'x-ai',
  qwen: 'qwen',
  moonshot: 'moonshotai',
  zhipu: 'z-ai',
  mistral: 'mistralai',
  minimax: 'minimax',
}

function normalizeModelId(model: string): string {
  return model.trim().toLowerCase().replace(/^~/u, '')
}

function stripGatewayModelPrefixes(model: string): string {
  return model
    .replace(/^(?:us|eu|apac|global)\./u, '')
    .replace(/^(?:anthropic|openai|deepseek|google|vertex|bedrock)\./u, '')
}

function getAnthropicClaudeAliases(model: string): string[] {
  const aliases = new Set<string>()
  const [, tail = model] = model.includes('/') ? model.split(/\/(.+)/u) : ['', model]
  const normalizedTail = stripGatewayModelPrefixes(tail)
  const canonicalTail = normalizedTail.replace(
    /^(claude-(?:sonnet|opus|haiku))-(\d+)-(\d+)(.*)$/u,
    '$1-$2.$3$4'
  )

  if (canonicalTail !== normalizedTail) {
    aliases.add(canonicalTail)
    aliases.add(`anthropic/${canonicalTail}`)
  }

  return [...aliases]
}

function getGatewayModelAliases(model: string): string[] {
  return [...getAnthropicClaudeAliases(model)]
}

function getModelLookupCandidates(provider: ChatProviderId, model: string): string[] {
  const normalizedModel = normalizeModelId(model)
  if (!normalizedModel) return []

  const candidates = new Set([normalizedModel])
  getGatewayModelAliases(normalizedModel).forEach((candidate) => candidates.add(candidate))
  const lastSlashIndex = normalizedModel.lastIndexOf('/')
  const pricePrefix = ProviderModelPricePrefixes[provider]

  if (pricePrefix && lastSlashIndex < 0) {
    candidates.add(`${pricePrefix}/${normalizedModel}`)
  }

  if (lastSlashIndex >= 0 && lastSlashIndex < normalizedModel.length - 1) {
    const modelTail = normalizedModel.slice(lastSlashIndex + 1)
    candidates.add(modelTail)
    getGatewayModelAliases(modelTail).forEach((candidate) => candidates.add(candidate))
  }

  return [...candidates]
}

function resolveModelPrice(provider: ChatProviderId, model: string): Nullable<ModelTokenPrice> {
  const candidates = getModelLookupCandidates(provider, model)

  for (const candidate of candidates) {
    const price = ExactModelPrices[candidate]
    if (price) return price
  }

  return null
}

function calculateTokenCost(
  price: ModelTokenPrice,
  inputTokens: number,
  outputTokens: number
): MessageCostEstimate {
  return {
    usd:
      (inputTokens / 1_000_000) * price.inputUsdPerMillion +
      (outputTokens / 1_000_000) * price.outputUsdPerMillion,
    inputTokens,
    outputTokens,
  }
}

function estimateTextTokens(model: string, role: 'user' | 'assistant', text: string): number {
  if (text.trim().isBlank) return 0

  return estimateContextUsage(model, '', [{ role, content: text }]).estimatedTokens
}

function extractChatMessageText(message: ChatMessage): string {
  const textBlocks: string[] = []

  for (const block of message.blocks) {
    if (block.type !== 'text') continue

    const text = block.text.trimEnd()
    if (text.isBlank) continue

    textBlocks.push(text)
  }

  return textBlocks.join('\n\n').trim()
}

function createEmptySessionCostEstimate(isRuntimeBacked: boolean): SessionCostEstimate {
  return {
    usd: 0,
    inputTokens: 0,
    outputTokens: 0,
    turnCount: 0,
    isRuntimeBacked,
    usageSource: isRuntimeBacked ? 'provider' : 'local-estimate',
    confidence: isRuntimeBacked ? 'high' : 'low',
  }
}

function addCostEstimate(accumulator: SessionCostEstimate, estimate: MessageCostEstimate): void {
  accumulator.usd += estimate.usd
  accumulator.inputTokens += estimate.inputTokens
  accumulator.outputTokens += estimate.outputTokens
  accumulator.turnCount += 1
}

export function resolveLatestRuntimeCostModel(input: {
  provider: ChatProviderId
  model: string
  turnContexts: ChatTurnContextSnapshot[]
}): Nullable<ResolvedCostModel> {
  let latest: Nullable<ResolvedCostModel & { timestamp: number; turn: number }> = null

  for (const context of input.turnContexts) {
    const runtimeModel = context.roleRuntimeModel
    const provider = runtimeModel?.provider ?? input.provider
    const model = (runtimeModel?.model ?? input.model).trim()
    const price = resolveModelPrice(provider, model)

    if (!price) continue
    if (
      latest &&
      (context.turn < latest.turn ||
        (context.turn === latest.turn && context.timestamp <= latest.timestamp))
    ) continue

    latest = {
      provider,
      model,
      timestamp: context.timestamp,
      turn: context.turn,
    }
  }

  return latest
    ? {
        provider: latest.provider,
        model: latest.model,
      }
    : null
}

function estimateVisibleSessionCost(input: {
  provider: ChatProviderId
  model: string
  messages: ChatMessage[]
}): Nullable<SessionCostEstimate> {
  const model = input.model.trim()
  const price = resolveModelPrice(input.provider, model)

  if (!price) return null

  const estimate = createEmptySessionCostEstimate(false)
  let latestQuestion = ''

  for (const message of input.messages) {
    const text = extractChatMessageText(message)

    if (message.role === 'user') {
      latestQuestion = text
      continue
    }

    if (message.role !== 'assistant' || text.isBlank) {
      continue
    }

    const inputTokens = estimateTextTokens(model, 'user', latestQuestion)
    const outputTokens = estimateTextTokens(model, 'assistant', text)
    addCostEstimate(estimate, calculateTokenCost(price, inputTokens, outputTokens))
  }

  return estimate
}

function estimateRuntimeTelemetryCost(input: {
  provider: ChatProviderId
  model: string
  usageTelemetry: StreamUsageTelemetryPayload[]
  turnContexts?: LooseOptional<ChatTurnContextSnapshot[]>
}): Nullable<SessionCostEstimate> {
  if (input.usageTelemetry.isEmpty) return null

  const runtimeCostModel = input.turnContexts && !input.turnContexts.isEmpty
    ? resolveLatestRuntimeCostModel({
        provider: input.provider,
        model: input.model,
        turnContexts: input.turnContexts,
      })
    : null
  const estimate = createEmptySessionCostEstimate(true)

  for (const usage of input.usageTelemetry) {
    const outputTokens = usage.visibleOutputTokens ?? usage.outputTokens ?? 0

    if (isFiniteNumber(usage.costUsd)) {
      addCostEstimate(estimate, {
        usd: usage.costUsd,
        inputTokens: usage.inputTokens ?? 0,
        outputTokens,
      })
      estimate.usageSource = usage.source
      estimate.confidence = usage.confidence
      continue
    }

    const provider = usage.provider ?? runtimeCostModel?.provider ?? input.provider
    const model = (usage.model || runtimeCostModel?.model || input.model).trim()
    const price = resolveModelPrice(provider, model)
    if (!price) {
      continue
    }
    if (!isPresent(usage.inputTokens) && !isPresent(usage.outputTokens)) {
      continue
    }

    addCostEstimate(
      estimate,
      calculateTokenCost(price, usage.inputTokens ?? 0, outputTokens)
    )
    estimate.usageSource = usage.source
    estimate.confidence = usage.confidence
  }

  return estimate.turnCount > 0 ? estimate : null
}

export function estimateMessageCost(input: {
  provider: ChatProviderId
  model: string
  question: string
  answer: string
}): Nullable<MessageCostEstimate> {
  const answer = input.answer.trim()
  if (answer.isBlank) return null

  const model = input.model.trim()
  const price = resolveModelPrice(input.provider, model)
  if (!price) return null

  const inputTokens = estimateTextTokens(model, 'user', input.question)
  const outputTokens = estimateTextTokens(model, 'assistant', answer)
  return calculateTokenCost(price, inputTokens, outputTokens)
}

export function estimateAssistantMessageCost(input: {
  provider: ChatProviderId
  model: string
  question: string
  answer: string
  turnContexts?: ChatTurnContextSnapshot[]
}): Nullable<MessageCostEstimate> {
  const answer = input.answer.trim()
  if (answer.isBlank) return null

  const runtimeCostModel = input.turnContexts && !input.turnContexts.isEmpty
    ? resolveLatestRuntimeCostModel({
        provider: input.provider,
        model: input.model,
        turnContexts: input.turnContexts,
      })
    : null

  return estimateMessageCost({
    ...input,
    provider: runtimeCostModel?.provider ?? input.provider,
    model: runtimeCostModel?.model ?? input.model,
  })
}

export function estimateSessionCost(input: {
  provider: ChatProviderId
  model: string
  messages: ChatMessage[]
  turnContexts?: ChatTurnContextSnapshot[]
  usageTelemetry?: StreamUsageTelemetryPayload[]
}): Nullable<SessionCostEstimate> {
  const runtimeEstimate = estimateRuntimeTelemetryCost({
    provider: input.provider,
    model: input.model,
    turnContexts: input.turnContexts,
    usageTelemetry: input.usageTelemetry ?? [],
  })
  if (runtimeEstimate) return runtimeEstimate

  const runtimeCostModel = input.turnContexts && !input.turnContexts.isEmpty
    ? resolveLatestRuntimeCostModel({
        provider: input.provider,
        model: input.model,
        turnContexts: input.turnContexts,
      })
    : null

  return estimateVisibleSessionCost({
    ...input,
    provider: runtimeCostModel?.provider ?? input.provider,
    model: runtimeCostModel?.model ?? input.model,
  })
}

export function formatMessageCostEstimate(locale: AppLocale, usd: number): string {
  const isChinese = locale.startsWith('zh')
  const amount = isChinese ? usd * CnyPerUsdEstimate : usd
  const symbol = isChinese ? '¥' : '$'

  if (amount <= 0) return `${symbol}0`

  if (amount < 0.0001) return `<${symbol}0.0001`

  if (amount < 0.01) return `${symbol}${amount.toFixed(4).replace(/0+$/u, '').replace(/\.$/u, '')}`

  if (amount < 1) return `${symbol}${amount.toFixed(3).replace(/0+$/u, '').replace(/\.$/u, '')}`

  return `${symbol}${amount.toFixed(2)}`
}
