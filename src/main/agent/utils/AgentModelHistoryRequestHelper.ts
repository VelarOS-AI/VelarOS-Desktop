import type { ModelMessage } from 'ai'
import { sanitizeModelHistoryForProvider } from './modelHistorySanitization'
import { assertValidModelHistoryForProvider } from './modelHistoryValidation'

type ModelHistoryRequestPhase = 'stream' | 'query'

function sanitizeHistoryForProvider(
  history: ModelMessage[],
  phase: ModelHistoryRequestPhase,
  turn: number | null
): ModelMessage[] {
  const sanitization = sanitizeModelHistoryForProvider(history)
  if (sanitization.changedMessages > 0) {
    history.splice(0, history.length, ...sanitization.history)
  }

  const providerHistory = history
  assertValidModelHistoryForProvider(providerHistory, { phase, turn })
  return providerHistory
}

export { sanitizeHistoryForProvider }
export type { ModelHistoryRequestPhase }
