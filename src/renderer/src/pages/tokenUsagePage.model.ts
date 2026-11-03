import type { AppLocale, StreamUsageTelemetryPayload } from '@velaros/ipc/protocol'

import { estimateSessionCost } from '@velaros-ai/ui/conversation'
import { isEmpty, isFiniteNumber, isPresent } from '@velaros-ai/velaros/core'
import type { ModelPricingCatalog } from '@velaros-ai/velaros/model/contracts'
import type { ChatProviderId } from '@velaros-ai/velaros/model/contracts'

import { BuiltInDesktopModelProviderPresets } from '@shared/DesktopModelCatalog'
import { type ChatTurnContextSnapshot } from '@/hooks/chat/runtime/hooks/useChat/index'
import {
  type ChatUsageRecords,
  createUsageLedgerAggregation,
  hasRecordedUsageModel,
  usageLedgerTotals,
} from '@/hooks/chat/state/session/chatUsageLedger'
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
    usageTelemetry: ChatUsageRecords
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
  unknownRequests: number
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
  usageKnown: boolean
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
      switch (part.toLowerCase()) {
        case 'gpt':
          return 'GPT'
        case 'ai':
          return 'AI'
        case 'deepseek':
          return 'DeepSeek'
        default:
          if (/^\d+(?:\.\d+)?$/u.test(part)) return part
          return part.charAt(0).toUpperCase() + part.slice(1)
      }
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
  // 请求自身记下的模型优先；后续选模或迟到的 turn context 不能重写历史计费归属。
  if (hasRecordedUsageModel(usage)) {
    const provider = projectModelChatProviderId(usage.provider)
    return {
      provider,
      providerLabel: formatProviderLabel(usage.provider!),
      model: usage.model,
      context: null,
    }
  }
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
  const providerModel = runtimeModel?.providerModel?.trim() ?? ''
  const model =
    providerModel ||
    (usage.model !== 'auto' ? usage.model : '') ||
    runtimeModel?.model ||
    session.selectedModel
  // 没记服务商的用量按模型 id 的前缀归属：Desktop 记下的模型 id 是「服务商/模型」
  const providerFromModel = model.includes('/') ? model.slice(0, model.indexOf('/')) : ''
  const provider = projectModelChatProviderId(
    usage.provider ?? runtimeModel?.provider ?? session.selectedProvider ?? providerFromModel
  )

  return {
    provider,
    providerLabel: formatProviderLabel(provider || 'unknown'),
    model: model.trim() || 'auto',
    context: closestContext,
  }
}

function resolveUsageRecord(
  session: TokenUsageSourceSession,
  usage: StreamUsageTelemetryPayload,
  locale: AppLocale,
  pricingCatalog?: LooseOptional<ModelPricingCatalog>
): Nullable<ResolvedUsageRecord> {
  if (!Number.isFinite(usage.timestamp) || usage.timestamp < 0) return null

  const outputTokens = Math.max(0, usage.visibleOutputTokens ?? usage.outputTokens ?? 0)
  const inputTokens = Math.max(
    0,
    usage.inputTokens ?? Math.max(0, (usage.totalTokens ?? outputTokens) - outputTokens)
  )
  const totalTokens = Math.max(0, usage.totalTokens ?? inputTokens + outputTokens)
  const missingUsage =
    usage.coverage === 'unknown' ||
    usage.coverage === 'inflight' ||
    !isPresent(usage.inputTokens) ||
    !isPresent(usage.outputTokens)
  if (totalTokens === 0 && !isFiniteNumber(usage.costUsd) && !missingUsage) return null

  const resolvedModel = resolveRuntimeModel(session, usage)
  const usageWithResolvedModel: StreamUsageTelemetryPayload = {
    ...usage,
    provider: resolvedModel.provider ?? usage.provider,
    model: resolvedModel.model,
  }
  const reportedCost = isFiniteNumber(usage.costUsd) ? Math.max(0, usage.costUsd) : null
  const estimated =
    !isPresent(reportedCost) && resolvedModel.provider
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
  const estimatedCost = estimated && !estimated.hasUnpricedUsage ? estimated.usd : null

  return {
    timestamp: usage.timestamp,
    provider: resolvedModel.providerLabel,
    model: resolvedModel.model,
    label: formatModelLabel(resolvedModel.model, locale),
    inputTokens,
    outputTokens,
    totalTokens,
    costUsd: reportedCost ?? estimatedCost ?? 0,
    costEstimated: !isPresent(reportedCost) && isPresent(estimatedCost),
    costKnown: isPresent(reportedCost) || (!missingUsage && isPresent(estimatedCost)),
    usageKnown: !missingUsage,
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

interface TokenUsageOverviewInput {
  sessions: TokenUsageSourceSession[]
  selection: TokenUsageRangeSelection
  locale: AppLocale
  minimumDate?: string
  now?: number
  pricingCatalog?: LooseOptional<ModelPricingCatalog>
}

interface UsageOverviewAggregate {
  inputTokens: number
  outputTokens: number
  totalTokens: number
  costUsd: number
  hasEstimatedCost: boolean
  hasUnpricedUsage: boolean
  unknownRequests: number
  buckets: ReadonlyMap<
    number,
    Pick<TokenUsageBucket, 'inputTokens' | 'outputTokens' | 'totalTokens' | 'costUsd'>
  >
  models: ReadonlyMap<string, Omit<TokenUsageModelBreakdown, 'share'>>
}

/** 日期、价格或语言改变时重新构建；同一视图内只汇总新请求和迟到修正的索引路径。 */
export function createTokenUsageOverviewBuilder(
  input: Omit<TokenUsageOverviewInput, 'sessions'>
): (sessions: TokenUsageSourceSession[]) => TokenUsageOverview {
  const range = resolveRange(input.selection, input.now ?? Date.now(), input.minimumDate)
  const buckets = createBuckets(input.locale, range.start, range.end, range.hourly)
  const startAt = range.start.getTime()
  const endAt = range.end.getTime()
  const empty: UsageOverviewAggregate = {
    inputTokens: 0,
    outputTokens: 0,
    totalTokens: 0,
    costUsd: 0,
    hasEstimatedCost: false,
    hasUnpricedUsage: false,
    unknownRequests: 0,
    buckets: new Map(),
    models: new Map(),
  }
  const merge = (
    left: UsageOverviewAggregate,
    right: UsageOverviewAggregate
  ): UsageOverviewAggregate => {
    if (left === empty) return right
    if (right === empty) return left
    const mergedBuckets = new Map(left.buckets)
    for (const [key, value] of right.buckets) {
      const prior = mergedBuckets.get(key)
      mergedBuckets.set(
        key,
        prior
          ? {
              inputTokens: prior.inputTokens + value.inputTokens,
              outputTokens: prior.outputTokens + value.outputTokens,
              totalTokens: prior.totalTokens + value.totalTokens,
              costUsd: prior.costUsd + value.costUsd,
            }
          : value
      )
    }
    const models = new Map(left.models)
    for (const [key, value] of right.models) {
      const prior = models.get(key)
      models.set(
        key,
        prior
          ? {
              ...value,
              inputTokens: prior.inputTokens + value.inputTokens,
              outputTokens: prior.outputTokens + value.outputTokens,
              totalTokens: prior.totalTokens + value.totalTokens,
              costUsd: prior.costUsd + value.costUsd,
              hasUnpricedUsage: prior.hasUnpricedUsage || value.hasUnpricedUsage,
            }
          : value
      )
    }
    return {
      inputTokens: left.inputTokens + right.inputTokens,
      outputTokens: left.outputTokens + right.outputTokens,
      totalTokens: left.totalTokens + right.totalTokens,
      costUsd: left.costUsd + right.costUsd,
      hasEstimatedCost: left.hasEstimatedCost || right.hasEstimatedCost,
      hasUnpricedUsage: left.hasUnpricedUsage || right.hasUnpricedUsage,
      unknownRequests: left.unknownRequests + right.unknownRequests,
      buckets: mergedBuckets,
      models,
    }
  }
  const aggregateRecord = (
    session: TokenUsageSourceSession,
    usage: StreamUsageTelemetryPayload
  ): UsageOverviewAggregate => {
    if (usage.timestamp < startAt || usage.timestamp > endAt) return empty
    const record = resolveUsageRecord(session, usage, input.locale, input.pricingCatalog)
    if (!record) return empty
    const key = `${record.provider}\u0000${record.model}`
    const amounts = {
      inputTokens: record.inputTokens,
      outputTokens: record.outputTokens,
      totalTokens: record.totalTokens,
      costUsd: record.costKnown ? record.costUsd : 0,
    }
    const bucketIndex = buckets.findIndex(
      (bucket) => record.timestamp >= bucket.startAt && record.timestamp <= bucket.endAt
    )
    return {
      ...amounts,
      hasEstimatedCost: record.costEstimated,
      hasUnpricedUsage: !record.costKnown,
      unknownRequests: record.usageKnown ? 0 : 1,
      buckets: bucketIndex < 0 ? new Map() : new Map([[bucketIndex, amounts]]),
      models: new Map([
        [
          key,
          {
            ...amounts,
            key,
            provider: record.provider,
            model: record.model,
            label: record.label,
            hasUnpricedUsage: !record.costKnown,
          },
        ],
      ]),
    }
  }
  const explicitSession: TokenUsageSourceSession = {
    selectedProvider: null,
    selectedModel: '',
    runtime: { usageTelemetry: [] },
    turnContexts: [],
  }
  const explicit = createUsageLedgerAggregation({
    empty,
    merge,
    record: (usage) =>
      hasRecordedUsageModel(usage) ? aggregateRecord(explicitSession, usage) : empty,
  })
  // 旧记录需要会话的模型背景；只在确有旧记录时处理，并在背景改变后重新推导。
  const legacy = new WeakMap<
    ChatTurnContextSnapshot[],
    Map<string, (records: ChatUsageRecords) => UsageOverviewAggregate>
  >()
  return (sessions) => {
    let totals = empty
    for (const session of sessions) {
      const records = session.runtime.usageTelemetry
      totals = merge(totals, explicit(records))
      if (usageLedgerTotals(records).unresolvedModels === 0) continue
      let contexts = legacy.get(session.turnContexts)
      if (!contexts) {
        contexts = new Map()
        legacy.set(session.turnContexts, contexts)
      }
      const key = JSON.stringify([session.selectedProvider, session.selectedModel])
      let aggregate = contexts.get(key)
      if (!aggregate) {
        aggregate = createUsageLedgerAggregation({
          empty,
          merge,
          record: (usage) =>
            hasRecordedUsageModel(usage) ? empty : aggregateRecord(session, usage),
        })
        contexts.set(key, aggregate)
      }
      totals = merge(totals, aggregate(records))
    }
    return {
      ...totals,
      startAt,
      endAt,
      buckets: buckets.map((bucket, index) => ({ ...bucket, ...totals.buckets.get(index) })),
      models: [...totals.models.values()]
        .sort((left, right) => right.totalTokens - left.totalTokens)
        .map((model) => ({
          ...model,
          share: totals.totalTokens > 0 ? (model.totalTokens / totals.totalTokens) * 100 : 0,
        })),
    }
  }
}

export function buildTokenUsageOverview(input: TokenUsageOverviewInput): TokenUsageOverview {
  return createTokenUsageOverviewBuilder(input)(input.sessions)
}
