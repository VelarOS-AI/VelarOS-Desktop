import type {
  ActiveContextGovernanceReport,
  ActiveContextGovernanceSeverity,
  ActiveContextGovernanceSuggestion,
  AppLocale,
  ChatContextEvidenceRecord,
  ChatContextPipelineStageRun,
  ChatContextRetrievalHandle,
  ChatContextRetrievalIndexDiagnostics,
  ChatContextRetrievalQueryTraceEntry,
  ChatSessionContextView,
} from '@velaros/core/types'

import type { ChatRuntimeContextUsageEstimate } from '@hooks/chat'

const MaxPressureZones = 6
const MaxRetrievalQueries = 6
const MaxEvidenceRecords = 12
const MaxRetrievalHandles = 8
const LowRetrievalScoreThreshold = 0.35

function isFiniteDebugNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

function isDebugPresent<T>(value: T | null | undefined): value is T {
  return value !== null && value !== undefined
}

export interface ContextOSPressureZoneSummary {
  zone: string
  chars: number
  estimatedTokens: number
  entries: number
  topReason: Nullable<string>
  topAction: Nullable<string>
  overBudgetTokens: Nullable<number>
}

export interface ContextOSOverviewSummary {
  contextViewId: Nullable<string>
  contextViewProfile: Nullable<string>
  model: Nullable<string>
  tokenPercent: Nullable<number>
  payloadPercent: Nullable<number>
  estimatedTokens: Nullable<number>
  pressureKind: Nullable<string>
  retrievalFresh: Nullable<boolean>
  retrievalStaleReason: Nullable<string>
  messageCount: number
  toolPayloadCount: number
  evidenceCount: number
  retrievalHandleCount: number
  governanceSuggestionCount: number
  actionableGovernanceSuggestionCount: number
}

export interface ContextOSPresentationModel {
  overview: ContextOSOverviewSummary
  pressureZones: ContextOSPressureZoneSummary[]
  pipelineStages: ChatContextPipelineStageRun[]
  retrievalQueries: ChatContextRetrievalQueryTraceEntry[]
  evidenceRecords: ChatContextEvidenceRecord[]
  retrievalHandles: ChatContextRetrievalHandle[]
  governanceSuggestions: ActiveContextGovernanceSuggestion[]
  hidden: {
    ordinaryRetrievalQueryCount: number
    keepSuggestionCount: number
  }
}

export interface BuildContextOSPresentationModelInput {
  locale: AppLocale
  contextView?: LooseOptional<ChatSessionContextView>
  contextViews?: ChatSessionContextView[]
  retrievalIndexDiagnostics?: LooseOptional<ChatContextRetrievalIndexDiagnostics>
  activeContextGovernanceReport?: LooseOptional<ActiveContextGovernanceReport>
  lastContextUsageEstimate?: LooseOptional<ChatRuntimeContextUsageEstimate>
}

function nullableNumber(value: unknown): Nullable<number> {
  return isFiniteDebugNumber(value) ? value : null
}

function severityRank(severity: ActiveContextGovernanceSeverity): number {
  switch (severity) {
    case 'high':
      return 3
    case 'medium':
      return 2
    case 'low':
      return 1
  }
}

function evidenceImportanceRank(record: ChatContextEvidenceRecord): number {
  switch (record.importance) {
    case 'pinned':
      return 4
    case 'high':
      return 3
    case 'medium':
      return 2
    case 'low':
      return 1
  }
}

function buildPressureZones(
  estimate: LooseOptional<ChatRuntimeContextUsageEstimate>
): ContextOSPressureZoneSummary[] {
  if (!estimate?.ledger?.length) return []

  const zones = new Map<string, ContextOSPressureZoneSummary>()
  for (const entry of estimate.ledger) {
    const current = zones.get(entry.zone) ?? {
      zone: entry.zone,
      chars: 0,
      estimatedTokens: 0,
      entries: 0,
      topReason: null,
      topAction: null,
      overBudgetTokens: null,
    }
    current.chars += Math.max(0, entry.chars)
    current.estimatedTokens += Math.max(0, entry.estimatedTokens)
    current.entries += 1

    const currentTopTokens = current.topReason
      ? Math.max(...estimate.ledger.filter((item) => item.zone === entry.zone).map((item) => item.estimatedTokens))
      : -1
    if (entry.estimatedTokens >= currentTopTokens) {
      current.topReason = entry.reason
      current.topAction = entry.action
    }
    if (isFiniteDebugNumber(entry.zoneOverBudgetTokens)) {
      current.overBudgetTokens = Math.max(current.overBudgetTokens ?? 0, entry.zoneOverBudgetTokens)
    }
    zones.set(entry.zone, current)
  }

  return [...zones.values()]
    .sort((left, right) => right.estimatedTokens - left.estimatedTokens)
    .slice(0, MaxPressureZones)
}

export function shouldShowContextOSRetrievalQuery(
  query: ChatContextRetrievalQueryTraceEntry
): boolean {
  return Boolean(
    query.warning ||
      query.repeated ||
      query.retrievalCount > 1 ||
      query.returnedCount === 0 ||
      query.matchedCount === 0 ||
      (isFiniteDebugNumber(query.topScore) && query.topScore < LowRetrievalScoreThreshold)
  )
}

function buildVisibleRetrievalQueries(
  diagnostics: LooseOptional<ChatContextRetrievalIndexDiagnostics>
): ChatContextRetrievalQueryTraceEntry[] {
  if (!diagnostics?.recentQueries?.length) return []

  return diagnostics.recentQueries
    .filter(shouldShowContextOSRetrievalQuery)
    .sort((left, right) => right.requestedAt - left.requestedAt)
    .slice(0, MaxRetrievalQueries)
}

function buildVisibleEvidenceRecords(
  contextView: LooseOptional<ChatSessionContextView>
): ChatContextEvidenceRecord[] {
  if (!contextView?.evidenceLedger?.length) return []

  return [...contextView.evidenceLedger]
    .sort(
      (left, right) =>
        evidenceImportanceRank(right) - evidenceImportanceRank(left) ||
        (right.score ?? 0) - (left.score ?? 0) ||
        right.createdAt - left.createdAt
    )
    .slice(0, MaxEvidenceRecords)
}

function buildVisibleRetrievalHandles(
  contextView: LooseOptional<ChatSessionContextView>
): ChatContextRetrievalHandle[] {
  if (!contextView?.retrievalHandles?.length) return []

  return [...contextView.retrievalHandles]
    .sort((left, right) => right.priority - left.priority || right.estimatedChars - left.estimatedChars)
    .slice(0, MaxRetrievalHandles)
}

function buildVisibleGovernanceSuggestions(
  report: LooseOptional<ActiveContextGovernanceReport>
): ActiveContextGovernanceSuggestion[] {
  if (!report?.suggestions?.length) return []

  return report.suggestions
    .filter((suggestion) => suggestion.action !== 'keep')
    .sort(
      (left, right) =>
        severityRank(right.severity) - severityRank(left.severity) ||
        right.score - left.score
    )
}

export function buildContextOSPresentationModel({
  contextView = null,
  retrievalIndexDiagnostics = null,
  activeContextGovernanceReport = null,
  lastContextUsageEstimate = null,
}: BuildContextOSPresentationModelInput): ContextOSPresentationModel {
  const retrievalQueries = buildVisibleRetrievalQueries(retrievalIndexDiagnostics)
  const governanceSuggestions = buildVisibleGovernanceSuggestions(activeContextGovernanceReport)
  const keepSuggestionCount =
    activeContextGovernanceReport?.suggestions.filter((suggestion) => suggestion.action === 'keep').length ?? 0

  return {
    overview: {
      contextViewId: contextView?.id ?? null,
      contextViewProfile: contextView?.pipeline.profile ?? null,
      model: contextView?.model ?? lastContextUsageEstimate?.model ?? null,
      tokenPercent: nullableNumber(lastContextUsageEstimate?.tokenPercent ?? contextView?.estimatedAfter.percent),
      payloadPercent: nullableNumber(lastContextUsageEstimate?.payloadPercent),
      estimatedTokens: nullableNumber(
        lastContextUsageEstimate?.estimatedTokens ?? contextView?.estimatedAfter.estimatedTokens
      ),
      pressureKind: lastContextUsageEstimate?.pressureKind ?? null,
      retrievalFresh: isDebugPresent(retrievalIndexDiagnostics?.fresh)
        ? retrievalIndexDiagnostics!.fresh
        : null,
      retrievalStaleReason: retrievalIndexDiagnostics?.staleReason ?? null,
      messageCount: retrievalIndexDiagnostics?.messageCount ?? contextView?.sourceMessageCount ?? 0,
      toolPayloadCount: retrievalIndexDiagnostics?.toolPayloadCount ?? 0,
      evidenceCount: contextView?.evidenceLedger.length ?? retrievalIndexDiagnostics?.evidenceCount ?? 0,
      retrievalHandleCount: contextView?.retrievalHandles.length ?? 0,
      governanceSuggestionCount: activeContextGovernanceReport?.suggestions.length ?? 0,
      actionableGovernanceSuggestionCount: governanceSuggestions.length,
    },
    pressureZones: buildPressureZones(lastContextUsageEstimate),
    pipelineStages: contextView?.pipeline.stages ?? [],
    retrievalQueries,
    evidenceRecords: buildVisibleEvidenceRecords(contextView),
    retrievalHandles: buildVisibleRetrievalHandles(contextView),
    governanceSuggestions,
    hidden: {
      ordinaryRetrievalQueryCount: Math.max(
        0,
        (retrievalIndexDiagnostics?.recentQueries.length ?? 0) - retrievalQueries.length
      ),
      keepSuggestionCount,
    },
  }
}
