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

interface AgentHistoryToolContext {
  codingSession: AgentHistoryCodingSession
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

function modelSanitizeOptions(
  toolContext: AgentHistoryToolContext
): SanitizeModelHistoryOptions | undefined {
  return workspaceSanitizeOptions(toolContext.codingSession)
}

export {
  modelSanitizeOptions,
  sanitizeHistoryForProvider,
  workspaceSanitizeOptions,
}
export type { ModelHistoryRequestPhase, SanitizeModelHistoryOptions }
export type { AgentHistoryCodingSession, AgentHistoryToolContext }
export { workspaceSanitizeOptions as buildWorkspaceHistorySanitizeOptions }
export { modelSanitizeOptions as buildModelHistorySanitizeOptions }
