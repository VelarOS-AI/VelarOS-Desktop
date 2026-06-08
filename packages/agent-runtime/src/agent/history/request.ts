import type { ModelMessage } from 'ai'

import type { ChatContextEvidenceRecord } from '@velaros/core/types'

import { mapInternalFollowUpsForProvider } from './internalMessages'
import {
  sanitizeModelHistory,
  type SanitizeModelHistoryOptions,
} from './sanitize'
import { assertValidModelHistory } from './validate'

type ModelHistoryRequestPhase = 'stream' | 'query'

interface AgentHistoryCodingSession {
  getWorkspaceRevisionHints: () => Record<string, string>
  getWorkspaceExternallyTouchedPaths: () => readonly string[]
}

type AgentHistoryOrchestratorTraceEffect = {
  effectKind: string
  memoryAccess?: string
}

interface AgentHistoryOrchestratorTrace {
  toolCallId: string
  phase: string
  effect: AgentHistoryOrchestratorTraceEffect
}

interface AgentHistoryOrchestrator {
  getSnapshot: () => Nullable<{ mode?: string; phase?: string }>
  listToolTraces: () => AgentHistoryOrchestratorTrace[]
}

interface AgentHistoryToolContext {
  codingSession: AgentHistoryCodingSession
  orchestrator?: LooseOptional<AgentHistoryOrchestrator>
  sessionId?: string
  evidenceLedger?: readonly ChatContextEvidenceRecord[]
  /** Context OS 派生视图已激活时，跳过 conversation 级 fold，避免与 view compaction 重复。 */
  contextViewActive?: boolean
}

function sanitizeHistoryForProvider(
  history: ModelMessage[],
  phase: ModelHistoryRequestPhase,
  turn: Nullable<number>,
  options: LooseOptional<SanitizeModelHistoryOptions> = undefined
): ModelMessage[] {
  const sanitization = sanitizeModelHistory(history, options || undefined)
  if (sanitization.changedMessages > 0) {
    history.splice(0, history.length, ...sanitization.history)
  }

  const providerMapping = mapInternalFollowUpsForProvider(history)
  const providerHistory = providerMapping.history
  assertValidModelHistory(providerHistory, { phase, turn })
  return providerHistory
}

/** 合并内核修订提示和外部文件改动，用于供应方历史清洗。 */
function workspaceSanitizeOptions(
  codingSession: AgentHistoryCodingSession
): SanitizeModelHistoryOptions | undefined {
  const revisionHints = codingSession.getWorkspaceRevisionHints()
  const externalTouches = codingSession.getWorkspaceExternallyTouchedPaths()
  const hasRev = revisionHints && !Object.keys(revisionHints).isEmpty
  const hasExt = externalTouches && !externalTouches.isEmpty
  if (!hasRev && !hasExt) return undefined

  return {
    workspaceRevisionByPath: optionalWhen(hasRev, revisionHints),
    workspaceExternallyTouchedPaths: optionalWhen(hasExt, externalTouches),
  }
}

function collectOrchestratorRedactedToolCallIds(toolContext: AgentHistoryToolContext): string[] {
  const snapshot = toolContext.orchestrator?.getSnapshot()
  if (!snapshot || snapshot.mode !== 'on') return []

  if (snapshot.phase === 'Discovery' || snapshot.phase === 'Replay') return []

  const traces = toolContext.orchestrator!.listToolTraces()
  const redactedIds = new Set<string>()
  for (const trace of traces) {
    if (trace.phase !== 'Discovery') {
      continue
    }

    const effectKind = trace.effect.effectKind
    const shouldRedact =
      effectKind === 'read' ||
      effectKind === 'browser' ||
      (effectKind === 'memory' && trace.effect.memoryAccess === 'read')
    if (shouldRedact) {
      redactedIds.add(trace.toolCallId)
    }
  }

  return [...redactedIds]
}

function modelSanitizeOptions(
  toolContext: AgentHistoryToolContext
): SanitizeModelHistoryOptions | undefined {
  const workspaceOptions = workspaceSanitizeOptions(toolContext.codingSession)
  const redactedToolCallIds = collectOrchestratorRedactedToolCallIds(toolContext)
  if (!workspaceOptions && redactedToolCallIds.isEmpty) return undefined

  return {
    ...(workspaceOptions ?? {}),
    orchestratorRedactedToolCallIds: optionalWhen((!redactedToolCallIds.isEmpty), redactedToolCallIds),
  }
}

export {
  modelSanitizeOptions,
  sanitizeHistoryForProvider,
  workspaceSanitizeOptions,
}
export type { ModelHistoryRequestPhase, SanitizeModelHistoryOptions }
export type {
  AgentHistoryCodingSession,
  AgentHistoryOrchestrator,
  AgentHistoryOrchestratorTrace,
  AgentHistoryToolContext,
}
export { workspaceSanitizeOptions as buildWorkspaceHistorySanitizeOptions }
export { modelSanitizeOptions as buildModelHistorySanitizeOptions }
