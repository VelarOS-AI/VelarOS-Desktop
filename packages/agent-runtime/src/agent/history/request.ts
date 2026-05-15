import type { ModelMessage } from 'ai'

import {
  sanitizeModelHistory,
  type SanitizeModelHistoryOptions,
} from './sanitize'
import { assertValidModelHistory } from './validate'

type ModelHistoryRequestPhase = 'stream' | 'query'

interface AgentHistoryCodingSession {
  getWorkspaceRevisionHints?: () => Record<string, string>
  getWorkspaceExternallyTouchedPaths?: () => readonly string[]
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
  getSnapshot?: () => { mode?: string; phase?: string } | null
  listToolTraces?: () => AgentHistoryOrchestratorTrace[]
}

interface AgentHistoryToolContext {
  codingSession: AgentHistoryCodingSession
  orchestrator?: AgentHistoryOrchestrator | null
}

function sanitizeHistoryForProvider(
  history: ModelMessage[],
  phase: ModelHistoryRequestPhase,
  turn: number | null,
  options?: SanitizeModelHistoryOptions
): ModelMessage[] {
  const sanitization = sanitizeModelHistory(history, options)
  if (sanitization.changedMessages > 0) {
    history.splice(0, history.length, ...sanitization.history)
  }

  const providerHistory = history
  assertValidModelHistory(providerHistory, { phase, turn })
  return providerHistory
}

/** Merge kernel revision hints + external FS touches for provider history sanitize. */
function workspaceSanitizeOptions(
  codingSession: AgentHistoryCodingSession
): SanitizeModelHistoryOptions | undefined {
  const revisionHints = codingSession.getWorkspaceRevisionHints?.()
  const externalTouches = codingSession.getWorkspaceExternallyTouchedPaths?.()
  const hasRev = revisionHints && Object.keys(revisionHints).length > 0
  const hasExt = externalTouches && externalTouches.length > 0
  if (!hasRev && !hasExt) {
    return undefined
  }

  return {
    ...(hasRev ? { workspaceRevisionByPath: revisionHints } : {}),
    ...(hasExt ? { workspaceExternallyTouchedPaths: externalTouches } : {}),
  }
}

function collectOrchestratorRedactedToolCallIds(toolContext: AgentHistoryToolContext): string[] {
  const snapshot = toolContext.orchestrator?.getSnapshot?.()
  if (!snapshot || snapshot.mode !== 'on') {
    return []
  }

  if (snapshot.phase === 'Discovery' || snapshot.phase === 'Replay') {
    return []
  }

  const traces = toolContext.orchestrator?.listToolTraces?.() ?? []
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
  if (!workspaceOptions && !redactedToolCallIds.length) {
    return undefined
  }

  return {
    ...(workspaceOptions ?? {}),
    ...(redactedToolCallIds.length ? { orchestratorRedactedToolCallIds: redactedToolCallIds } : {}),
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
