import { TimerScope } from '@velaros/core/utils/TimerScope'

import { safeFetch } from '../../network/FetchSafety'
import type { ToolContext } from '../../ToolTypes'

import type { Observation, WaitTarget } from './WaitForObservation'
import { buildTextExcerpt, errorMessage, isAbortError } from './WaitForObservationUtils'

const HTTP_REQUEST_TIMEOUT_MS = 5_000

export async function observeHttp(
  target: Extract<WaitTarget, { kind: 'http' }>,
  ctx: ToolContext
): Promise<Observation> {
  const controller = new AbortController()
  const abort = (): void => controller.abort(ctx.abortSignal.reason)
  ctx.abortSignal.addEventListener('abort', abort, { once: true })
  const timers = new TimerScope({ name: 'wait_for_observation.http' })
  const timeout = timers.after(HTTP_REQUEST_TIMEOUT_MS, () => controller.abort(), { unref: true })

  try {
    const response = await safeFetch(target.url, { signal: controller.signal })
    const text = target.textIncludes ? await response.text() : ''
    const statusMatched = target.expectedStatus
      ? response.status === target.expectedStatus
      : response.ok
    const textMatched = target.textIncludes ? text.includes(target.textIncludes) : true
    const matched = statusMatched && textMatched

    return {
      kind: 'http',
      matched,
      summary: matched
        ? `HTTP ${target.url} matched the expected response.`
        : buildHttpMissSummary(target, response.status, statusMatched, textMatched),
      evidence: {
        url: target.url,
        status: response.status,
        ok: response.ok,
        statusText: response.statusText,
        textExcerpt: target.textIncludes ? buildTextExcerpt(text, target.textIncludes) : null,
      },
    }
  } catch (error) {
    if (isAbortError(error) && ctx.abortSignal.aborted) {
      throw error
    }

    return {
      kind: 'http',
      matched: false,
      summary: `HTTP ${target.url} is not observable yet: ${errorMessage(error)}`,
      evidence: {
        url: target.url,
        error: errorMessage(error),
      },
    }
  } finally {
    timeout.cancel()
    timers.dispose()
    ctx.abortSignal.removeEventListener('abort', abort)
  }
}

function buildHttpMissSummary(
  target: Extract<WaitTarget, { kind: 'http' }>,
  status: number,
  statusMatched: boolean,
  textMatched: boolean
): string {
  if (!statusMatched)
    return `HTTP ${target.url} returned ${status}; waiting for ${target.expectedStatus ?? '2xx'}.`

  if (!textMatched)
    return `HTTP ${target.url} response does not include "${target.textIncludes ?? ''}" yet.`

  return `HTTP ${target.url} did not match yet.`
}
