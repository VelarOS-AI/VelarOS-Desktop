import type { ModelMessage } from 'ai'
import {
  sanitizeModelHistoryForProvider,
  type SanitizeModelHistoryOptions,
} from './modelHistorySanitization'
import { assertValidModelHistoryForProvider } from './modelHistoryValidation'
import type { ToolCodingSessionApi } from '../../tools/ToolContextTypes'

type ModelHistoryRequestPhase = 'stream' | 'query'

function sanitizeHistoryForProvider(
  history: ModelMessage[],
  phase: ModelHistoryRequestPhase,
  turn: number | null,
  options?: SanitizeModelHistoryOptions,
): ModelMessage[] {
  const sanitization = sanitizeModelHistoryForProvider(history, options)
  if (sanitization.changedMessages > 0) {
    history.splice(0, history.length, ...sanitization.history)
  }

  const providerHistory = history
  assertValidModelHistoryForProvider(providerHistory, { phase, turn })
  return providerHistory
}

/** Merge kernel revision hints + external FS touches for provider history sanitize. */
function buildWorkspaceHistorySanitizeOptions(
  codingSession: ToolCodingSessionApi,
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

export { sanitizeHistoryForProvider, buildWorkspaceHistorySanitizeOptions }
export type { ModelHistoryRequestPhase, SanitizeModelHistoryOptions }
