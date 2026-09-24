import type {
  AppLocale,
  ChatContextEvidenceRecord,
  ChatContextPipelineStageRun,
  ChatContextRetrievalHandle,
  ChatSessionContextView,
} from '@velaros-ai/agent/protocol'
import { isFiniteNumber } from '@velaros-ai/core'

import type { ChatRuntimeContextUsageEstimate } from '@hooks/chat'

const MaxPressureZones = 6
const MaxEvidenceRecords = 12
const MaxRetrievalHandles = 8

interface ContextOSPressureZoneSummary {
  zone: string
  chars: number
  estimatedTokens: number
  entries: number
  topReason: Nullable<string>
  topAction: Nullable<string>
  overBudgetTokens: Nullable<number>
}

interface ContextOSOverviewSummary {
  contextViewId: Nullable<string>
  contextViewProfile: Nullable<string>
  model: Nullable<string>
  tokenPercent: Nullable<number>
  payloadPercent: Nullable<number>
  estimatedTokens: Nullable<number>
  pressureKind: Nullable<string>
  evidenceCount: number
  retrievalHandleCount: number
}

export interface ContextOSPresentationModel {
  overview: ContextOSOverviewSummary
  pressureZones: ContextOSPressureZoneSummary[]
  pipelineStages: ChatContextPipelineStageRun[]
  evidenceRecords: ChatContextEvidenceRecord[]
  retrievalHandles: ChatContextRetrievalHandle[]
}

interface BuildContextOSPresentationModelInput {
  locale: AppLocale
  contextView?: LooseOptional<ChatSessionContextView>
  contextViews?: ChatSessionContextView[]
  lastContextUsageEstimate?: LooseOptional<ChatRuntimeContextUsageEstimate>
}

function nullableNumber(value: unknown): Nullable<number> {
  return isFiniteNumber(value) ? value : null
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
      ? Math.max(
          ...estimate.ledger
            .filter((item) => item.zone === entry.zone)
            .map((item) => item.estimatedTokens)
        )
      : -1
    if (entry.estimatedTokens >= currentTopTokens) {
      current.topReason = entry.reason
      current.topAction = entry.action
    }
    if (isFiniteNumber(entry.zoneOverBudgetTokens)) {
      current.overBudgetTokens = Math.max(current.overBudgetTokens ?? 0, entry.zoneOverBudgetTokens)
    }
    zones.set(entry.zone, current)
  }

  return [...zones.values()]
    .sort((left, right) => right.estimatedTokens - left.estimatedTokens)
    .slice(0, MaxPressureZones)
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
    .sort(
      (left, right) => right.priority - left.priority || right.estimatedChars - left.estimatedChars
    )
    .slice(0, MaxRetrievalHandles)
}

export function buildContextOSPresentationModel({
  contextView = null,
  lastContextUsageEstimate = null,
}: BuildContextOSPresentationModelInput): ContextOSPresentationModel {
  return {
    overview: {
      contextViewId: contextView?.id ?? null,
      contextViewProfile: contextView?.pipeline.profile ?? null,
      model: contextView?.model ?? lastContextUsageEstimate?.model ?? null,
      tokenPercent: nullableNumber(
        lastContextUsageEstimate?.tokenPercent ?? contextView?.estimatedAfter.percent
      ),
      payloadPercent: nullableNumber(lastContextUsageEstimate?.payloadPercent),
      estimatedTokens: nullableNumber(
        lastContextUsageEstimate?.estimatedTokens ?? contextView?.estimatedAfter.estimatedTokens
      ),
      pressureKind: lastContextUsageEstimate?.pressureKind ?? null,
      evidenceCount: contextView?.evidenceLedger.length ?? 0,
      retrievalHandleCount: contextView?.retrievalHandles.length ?? 0,
    },
    pressureZones: buildPressureZones(lastContextUsageEstimate),
    pipelineStages: contextView?.pipeline.stages ?? [],
    evidenceRecords: buildVisibleEvidenceRecords(contextView),
    retrievalHandles: buildVisibleRetrievalHandles(contextView),
  }
}
