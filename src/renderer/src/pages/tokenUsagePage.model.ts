import type { AppLocale, StreamUsageTelemetryPayload } from '@velaros-ai/agent/protocol'
import { isEmpty, isFiniteNumber, isPresent } from '@velaros-ai/core'
import type { ModelPricingCatalog } from '@velaros-ai/model/contracts'
import type { ChatProviderId } from '@velaros-ai/model/contracts'
import { estimateSessionCost } from '@velaros-ai/ui/conversation'

import { BuiltInDesktopModelProviderPresets } from '@shared/model/DesktopModelCatalog'
import type { ChatTurnContextSnapshot } from '@hooks/chat'
import {
  projectConversationTurnContextForUi,
  projectModelChatProviderId,
  projectUsageTelemetryForConversationUi,
} from '@/runtime/conversation/projectProductConversationForUi'

type TokenUsageRangePreset = 'day' | 'week' | 'month'
export type TokenUsageRangeMode = TokenUsageRangePreset | 'custom'

export interface TokenUsageRangeSelection {
  mode: TokenUsageRangeMode
  anchorDate?: string
  endDate?: string
  startDate?: string
}

interface TokenUsageSourceSession {
  selectedProvider: Nullable<ChatProviderId>
  selectedModel: string
  runtime: {
    usageTelemetry: StreamUsageTelemetryPayload[]
  }
  turnContexts: ChatTurnContextSnapshot[]
}

export interface TokenUsageBucket {
  key: string
  label: string
  shortLabel: string
  startAt: number
  endAt: number
  inputTokens: number
  outputTokens: number
  totalTokens: number
  costUsd: number
}

export interface TokenUsageModelBreakdown {
  key: string
  provider: string
  model: string
  label: string
  inputTokens: number
  outputTokens: number
  totalTokens: number
  costUsd: number
  hasUnpricedUsage: boolean
  share: number
}

interface TokenUsageOverview {
  startAt: number
  endAt: number
  inputTokens: number
  outputTokens: number
  totalTokens: number
  costUsd: number
  hasEstimatedCost: boolean
  hasUnpricedUsage: boolean
  buckets: TokenUsageBucket[]
  models: TokenUsageModelBreakdown[]
}

interface ResolvedUsageRecord {
  timestamp: number
  provider: string
  model: string
  label: string
  inputTokens: number
  outputTokens: number
  totalTokens: number
  costUsd: number
  costEstimated: boolean
  costKnown: boolean
}

const RuntimeModelMatchWindowMs = 10 * 60 * 1_000

function startOfLocalDay(value: Date): Date {
  return new Date(value.getFullYear(), value.getMonth(), value.getDate())
}

function endOfLocalDay(value: Date): Date {
  return new Date(value.getFullYear(), value.getMonth(), value.getDate(), 23, 59, 59, 999)
}

function addLocalDays(value: Date, amount: number): Date {
  return new Date(value.getFullYear(), value.getMonth(), value.getDate() + amount)
}

function parseLocalDateInput(value: LooseOptional<string>): Nullable<Date> {
  const match = value?.match(/^(\d{4})-(\d{2})-(\d{2})$/u)
  if (!match) return null

  const year = +match[1]
  const month = +match[2] - 1
  const day = +match[3]
  const parsed = new Date(year, month, day)
  if (parsed.getFullYear() !== year || parsed.getMonth() !== month || parsed.getDate() !== day)
    return null

  return parsed
}

export function formatLocalDateInput(timestamp: number): string {
  const date = new Date(timestamp)
  const year = String(date.getFullYear()).padStart(4, '0')
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

export function createTokenUsageCalendarSelection(
  startDateValue: string,
  endDateValue: string
): TokenUsageRangeSelection {
  return {
    mode: 'custom',
    startDate: startDateValue,
    endDate: endDateValue,
  }
}

interface ResolvedTokenUsageRange {
  end: Date
  hourly: boolean
  start: Date
}

function clampRangeToAccountLifetime(
  range: ResolvedTokenUsageRange,
  now: number,
  minimumDateValue: LooseOptional<string>
): ResolvedTokenUsageRange {
  const today = startOfLocalDay(new Date(now))
  const maximumEnd = endOfLocalDay(today)
  const parsedMinimum = parseLocalDateInput(minimumDateValue)
  const minimumStart = parsedMinimum
    ? new Date(Math.min(startOfLocalDay(parsedMinimum).getTime(), today.getTime()))
    : null

  if (range.start.getTime() > today.getTime())
    return { start: today, end: maximumEnd, hourly: true }

  let start = range.start
  const end = new Date(Math.min(range.end.getTime(), maximumEnd.getTime()))
  if (minimumStart) {
    if (end.getTime() < minimumStart.getTime())
      return { start: minimumStart, end: endOfLocalDay(minimumStart), hourly: true }
    if (start.getTime() < minimumStart.getTime()) start = minimumStart
  }

  const hourly =
    startOfLocalDay(start).getTime() === startOfLocalDay(end).getTime() ? true : range.hourly
  return { start, end, hourly }
}

function resolveRange(
  selection: TokenUsageRangeSelection,
  now: number,
  minimumDateValue?: string
): ResolvedTokenUsageRange {
  const anchor = startOfLocalDay(parseLocalDateInput(selection.anchorDate) ?? new Date(now))
  let range: ResolvedTokenUsageRange

  switch (selection.mode) {
    case 'day':
      range = { start: anchor, end: endOfLocalDay(anchor), hourly: true }
      break
    case 'week': {
      const start = addLocalDays(anchor, -6)
      range = { start, end: endOfLocalDay(anchor), hourly: false }
      break
    }
    case 'month': {
      const start = new Date(anchor.getFullYear(), anchor.getMonth(), 1)
      const end = new Date(anchor.getFullYear(), anchor.getMonth() + 1, 0)
      range = { start, end: endOfLocalDay(end), hourly: false }
      break
    }
    case 'custom': {
      const selectedStart = startOfLocalDay(parseLocalDateInput(selection.startDate) ?? anchor)
      const selectedEnd = startOfLocalDay(parseLocalDateInput(selection.endDate) ?? selectedStart)
      const [start, end] =
        selectedStart.getTime() <= selectedEnd.getTime()
          ? [selectedStart, selectedEnd]
          : [selectedEnd, selectedStart]
      range = {
        start,
        end: endOfLocalDay(end),
        hourly: start.getTime() === end.getTime(),
      }
      break
    }
  }

  return clampRangeToAccountLifetime(range, now, minimumDateValue)
}

function formatProviderLabel(provider: string): string {
  const knownLabel = BuiltInDesktopModelProviderPresets.find(
    (preset) => preset.id === provider
  )?.label
  if (knownLabel) return knownLabel

  const labels: Record<string, string> = {
    anthropic: 'Anthropic',
    openai: 'OpenAI',
    openrouter: 'OpenRouter',
    google: 'Google',
    deepseek: 'DeepSeek',
    xai: 'xAI',
    'x-ai': 'xAI',
    qwen: 'Qwen',
    moonshot: 'Moonshot',
    moonshotai: 'Moonshot',
    zhipu: 'Zhipu',
    'z-ai': 'Zhipu',
    mistral: 'Mistral',
    mistralai: 'Mistral',
    minimax: 'MiniMax',
    ollama: 'Ollama',
    groq: 'Groq',
    cohere: 'Cohere',
    perplexity: 'Perplexity',
    volcengine: 'Volcengine',
    meta: 'Meta',
    'meta-llama': 'Meta',
  }
  return labels[provider] ?? provider
}

function formatModelLabel(model: string, locale: AppLocale): string {
  const normalized = model.trim().replace(/^~/u, '')
  const tail = normalized.includes('/')
    ? normalized.slice(normalized.lastIndexOf('/') + 1)
    : normalized
  if (!tail || tail === 'auto') return locale === 'zh-CN' ? '自动选择' : 'Automatic selection'

  return tail
    .split('-')
    .filter((part) => !!part)
    .map((part) => {
      const lower = part.toLowerCase()
      if (lower === 'gpt') return 'GPT'
      if (lower === 'ai') return 'AI'
      if (lower === 'deepseek') return 'DeepSeek'
      if (/^\d+(?:\.\d+)?$/u.test(part)) return part
      return part.charAt(0).toUpperCase() + part.slice(1)
    })
    .join(' ')
}

function resolveRuntimeModel(
  session: TokenUsageSourceSession,
  usage: StreamUsageTelemetryPayload
): {
  provider: Nullable<ChatProviderId>
  providerLabel: string
  model: string
  context: Nullable<ChatTurnContextSnapshot>
} {
  const sameTurnContexts = session.turnContexts.filter((context) => context.turn === usage.turn)
  const matchedByTurn = !isEmpty(sameTurnContexts)
  const candidateContexts = matchedByTurn ? sameTurnContexts : session.turnContexts
  let closestContext: Nullable<ChatTurnContextSnapshot> = null
  let closestDistance = Number.POSITIVE_INFINITY

  for (const context of candidateContexts) {
    if (!context.roleRuntimeModel) continue
    const distance = Math.abs(context.timestamp - usage.timestamp)
    if (distance >= closestDistance) continue
    closestContext = context
    closestDistance = distance
  }

  if (!matchedByTurn && closestDistance > RuntimeModelMatchWindowMs) closestContext = null

  const runtimeModel = closestContext?.roleRuntimeModel
  const provider = projectModelChatProviderId(
    usage.provider ?? runtimeModel?.provider ?? session.selectedProvider
  )
  const providerModel = runtimeModel?.providerModel?.trim() ?? ''
  const model =
    providerModel ||
    (usage.model !== 'auto' ? usage.model : '') ||
    runtimeModel?.model ||
    session.selectedModel
  const providerFromModel = providerModel.includes('/')
    ? providerModel.slice(0, providerModel.indexOf('/'))
    : ''

  return {
    provider,
    providerLabel: formatProviderLabel(provider || providerFromModel || 'unknown'),
    model: model.trim() || 'auto',
    context: closestContext,
  }
}

function resolveUsageRecord(
  session: TokenUsageSourceSession,
  usage: StreamUsageTelemetryPayload,
  locale: AppLocale,
  pricingCatalog?: LooseOptional<ModelPricingCatalog>,
  modelLabels?: LooseOptional<ReadonlyMap<string, string>>
): Nullable<ResolvedUsageRecord> {
  if (!Number.isFinite(usage.timestamp) || usage.timestamp < 0) return null

  const outputTokens = Math.max(0, usage.visibleOutputTokens ?? usage.outputTokens ?? 0)
  const inputTokens = Math.max(
    0,
    usage.inputTokens ?? Math.max(0, (usage.totalTokens ?? outputTokens) - outputTokens)
  )
  const totalTokens = Math.max(0, usage.totalTokens ?? inputTokens + outputTokens)
  if (totalTokens === 0 && !isFiniteNumber(usage.costUsd)) return null

  const resolvedModel = resolveRuntimeModel(session, usage)
  const usageWithResolvedModel: StreamUsageTelemetryPayload = {
    ...usage,
    provider: resolvedModel.provider ?? usage.provider,
    model: resolvedModel.model,
  }
  const estimated = resolvedModel.provider
    ? estimateSessionCost({
        provider: resolvedModel.provider,
        model: resolvedModel.model,
        pricingCatalog,
        messages: [],
        turnContexts: resolvedModel.context
          ? [projectConversationTurnContextForUi(resolvedModel.context)]
          : [],
        usageTelemetry: [projectUsageTelemetryForConversationUi(usageWithResolvedModel)],
      })
    : null
  const reportedCost = isFiniteNumber(usage.costUsd) ? Math.max(0, usage.costUsd) : null
  const estimatedCost = estimated && !estimated.hasUnpricedUsage ? estimated.usd : null

  return {
    timestamp: usage.timestamp,
    provider: resolvedModel.providerLabel,
    model: resolvedModel.model,
    // 托管模型落在遥测里的是不透明 id，只有目录里的 label 是人读得懂的名字；查不到才回落到 id 美化。
    label: modelLabels?.get(resolvedModel.model) ?? formatModelLabel(resolvedModel.model, locale),
    inputTokens,
    outputTokens,
    totalTokens,
    costUsd: reportedCost ?? estimatedCost ?? 0,
    costEstimated: !isPresent(reportedCost) && isPresent(estimatedCost),
    costKnown: isPresent(reportedCost) || isPresent(estimatedCost),
  }
}

function createBuckets(
  locale: AppLocale,
  start: Date,
  end: Date,
  hourly: boolean
): TokenUsageBucket[] {
  const buckets: TokenUsageBucket[] = []
  const formatter = new Intl.DateTimeFormat(locale, { month: 'numeric', day: 'numeric' })

  if (hourly) {
    for (let hour = 0; hour < 24; hour += 1) {
      const bucketStart = new Date(start.getFullYear(), start.getMonth(), start.getDate(), hour)
      const bucketEnd = new Date(
        start.getFullYear(),
        start.getMonth(),
        start.getDate(),
        hour,
        59,
        59,
        999
      )
      buckets.push({
        key: `${formatLocalDateInput(bucketStart.getTime())}-${hour}`,
        label: `${String(hour).padStart(2, '0')}:00`,
        shortLabel: `${hour}:00`,
        startAt: bucketStart.getTime(),
        endAt: bucketEnd.getTime(),
        inputTokens: 0,
        outputTokens: 0,
        totalTokens: 0,
        costUsd: 0,
      })
    }
    return buckets
  }

  for (
    let cursor = startOfLocalDay(start);
    cursor.getTime() <= end.getTime();
    cursor = addLocalDays(cursor, 1)
  ) {
    buckets.push({
      key: formatLocalDateInput(cursor.getTime()),
      label: formatter.format(cursor),
      shortLabel: formatter.format(cursor),
      startAt: cursor.getTime(),
      endAt: endOfLocalDay(cursor).getTime(),
      inputTokens: 0,
      outputTokens: 0,
      totalTokens: 0,
      costUsd: 0,
    })
  }

  return buckets
}

export function buildTokenUsageOverview(input: {
  sessions: TokenUsageSourceSession[]
  selection: TokenUsageRangeSelection
  locale: AppLocale
  minimumDate?: string
  now?: number
  pricingCatalog?: LooseOptional<ModelPricingCatalog>
  /** 托管模型 id → 展示名；缺席时模型名回落到 id 美化。 */
  modelLabels?: LooseOptional<ReadonlyMap<string, string>>
}): TokenUsageOverview {
  const now = input.now ?? Date.now()
  const range = resolveRange(input.selection, now, input.minimumDate)
  const buckets = createBuckets(input.locale, range.start, range.end, range.hourly)
  const modelMap = new Map<string, Omit<TokenUsageModelBreakdown, 'share'>>()
  let inputTokens = 0
  let outputTokens = 0
  let totalTokens = 0
  let costUsd = 0
  let hasEstimatedCost = false
  let hasUnpricedUsage = false

  input.sessions.forEach((session) => {
    session.runtime.usageTelemetry.forEach((usage) => {
      if (usage.timestamp < range.start.getTime() || usage.timestamp > range.end.getTime()) return
      const record = resolveUsageRecord(
        session,
        usage,
        input.locale,
        input.pricingCatalog,
        input.modelLabels
      )
      if (!record) return

      inputTokens += record.inputTokens
      outputTokens += record.outputTokens
      totalTokens += record.totalTokens
      costUsd += record.costUsd
      hasEstimatedCost ||= record.costEstimated
      hasUnpricedUsage ||= !record.costKnown

      const bucket = buckets.find(
        (candidate) => record.timestamp >= candidate.startAt && record.timestamp <= candidate.endAt
      )
      if (bucket) {
        bucket.inputTokens += record.inputTokens
        bucket.outputTokens += record.outputTokens
        bucket.totalTokens += record.totalTokens
        bucket.costUsd += record.costUsd
      }

      const key = `${record.provider}\u0000${record.model}`
      const current = modelMap.get(key) ?? {
        key,
        provider: record.provider,
        model: record.model,
        label: record.label,
        inputTokens: 0,
        outputTokens: 0,
        totalTokens: 0,
        costUsd: 0,
        hasUnpricedUsage: false,
      }
      current.inputTokens += record.inputTokens
      current.outputTokens += record.outputTokens
      current.totalTokens += record.totalTokens
      current.costUsd += record.costUsd
      current.hasUnpricedUsage ||= !record.costKnown
      modelMap.set(key, current)
    })
  })

  const models = [...modelMap.values()]
    .sort((left, right) => right.totalTokens - left.totalTokens)
    .map((model) => ({
      ...model,
      share: totalTokens > 0 ? (model.totalTokens / totalTokens) * 100 : 0,
    }))

  return {
    startAt: range.start.getTime(),
    endAt: range.end.getTime(),
    inputTokens,
    outputTokens,
    totalTokens,
    costUsd,
    hasEstimatedCost,
    hasUnpricedUsage,
    buckets,
    models,
  }
}
