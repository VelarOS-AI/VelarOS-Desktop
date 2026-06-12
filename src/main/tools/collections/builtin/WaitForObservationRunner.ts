import { TimerScope } from '@velaros/core/utils/TimerScope'

import type { ToolContext } from '../../ToolTypes'

import {
  buildInitialObservation,
  buildResult,
  createObserver,
  DEFAULT_INTERVAL_MS,
  DEFAULT_TIMEOUT_MS,
  type WaitForObservationInput,
  type WaitForObservationResult,
} from './WaitForObservation'
import { isAbortError } from './WaitForObservationUtils'

export async function runWaitForObservation(
  input: WaitForObservationInput,
  ctx: ToolContext
): Promise<WaitForObservationResult> {
  const timeoutMs = input.timeoutMs ?? DEFAULT_TIMEOUT_MS
  const intervalMs = input.intervalMs ?? DEFAULT_INTERVAL_MS
  const startedAt = Date.now()
  const deadline = startedAt + timeoutMs
  const timers = new TimerScope({ name: 'wait_for_observation' })
  let attempts = 0
  let lastObservation = buildInitialObservation(input.target)

  try {
    ctx.abortSignal.throwIfAborted()

    if (input.target.kind === 'duration') {
      attempts = 1
      await timers.sleep(timeoutMs, {
        signal: ctx.abortSignal,
        label: 'wait_for_observation.duration',
        unref: true,
      })
      lastObservation = {
        kind: 'duration',
        matched: true,
        summary: `Waited for ${timeoutMs}ms.`,
        evidence: null,
      }
      return buildResult('observed', input, startedAt, attempts, lastObservation)
    }

    const observe = createObserver(input.target, ctx, startedAt)

    while (Date.now() <= deadline) {
      ctx.abortSignal.throwIfAborted()
      attempts += 1
      lastObservation = await observe()

      if (lastObservation.matched) return buildResult('observed', input, startedAt, attempts, lastObservation)

      const remainingMs = deadline - Date.now()
      if (remainingMs <= 0) break

      await timers.sleep(Math.min(intervalMs, remainingMs), {
        signal: ctx.abortSignal,
        label: 'wait_for_observation.poll',
        unref: true,
      })
    }

    return buildResult('timeout', input, startedAt, attempts, lastObservation)
  } catch (error) {
    if (isAbortError(error)) return buildResult('aborted', input, startedAt, attempts, {
        ...lastObservation,
        summary: 'Wait was aborted before the observation condition matched.',
      })

    throw error
  } finally {
    timers.dispose()
  }
}
