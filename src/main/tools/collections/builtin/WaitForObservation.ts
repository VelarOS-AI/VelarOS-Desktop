import type { z } from 'zod'

import type { waitForObservationSchema } from './WaitForObservationSchemas'

export type WaitForObservationInput = z.infer<typeof waitForObservationSchema>
export type WaitTarget = WaitForObservationInput['target']

export interface Observation {
  kind: WaitTarget['kind']
  matched: boolean
  summary: string
  evidence: Nullable<Record<string, any>>
}

export interface WaitForObservationResult {
  status: 'observed' | 'timeout' | 'aborted'
  elapsedMs: number
  attempts: number
  reason: string
  targetKind: WaitTarget['kind']
  observation: Observation
  nextSuggestedAction: Nullable<string>
}

export type Observer = () => Promise<Observation>

export function buildResult(
  status: WaitForObservationResult['status'],
  input: WaitForObservationInput,
  startedAt: number,
  attempts: number,
  observation: Observation
): WaitForObservationResult {
  return {
    status,
    elapsedMs: Date.now() - startedAt,
    attempts,
    reason: input.reason,
    targetKind: input.target.kind,
    observation,
    nextSuggestedAction: buildNextSuggestedAction(status, observation),
  }
}

export function buildNextSuggestedAction(
  status: WaitForObservationResult['status'],
  observation: Observation
): Nullable<string> {
  switch (status) {
    case 'observed':
      return 'Use the returned observation evidence to decide the next action.'
    case 'timeout':
      return `Inspect the latest ${observation.kind} evidence, then either retry with a longer timeout or choose a different diagnostic step.`
    default:
      return null
  }
}

export function buildInitialObservation(target: WaitTarget): Observation {
  return {
    kind: target.kind,
    matched: false,
    summary: 'Observation has not run yet.',
    evidence: null,
  }
}

export { createObserver } from './WaitForObservationObservers'
export {
  DEFAULT_INTERVAL_MS,
  DEFAULT_TIMEOUT_MS,
  waitForObservationSchema,
} from './WaitForObservationSchemas'
export { isAbortError } from './WaitForObservationUtils'
