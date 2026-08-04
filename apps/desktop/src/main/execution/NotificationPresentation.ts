import type {
  ExecutionEventRecord, ExecutionRecord } from '@velaros-ai/agent/protocol'
import { isBlank, isString } from '@velaros-ai/core'

import { type SystemNotificationRequest } from '@velaros/ipc'

const DefaultCompletedExecutionNotificationTitle = 'Agent run completed'
const DefaultAttentionExecutionNotificationTitle = 'Agent run needs attention'

function buildExecutionNotificationRequest(execution: ExecutionRecord): SystemNotificationRequest {
  const completed = execution.status === 'completed'

  return {
    source: 'execution',
    title: resolveExecutionNotificationTitle(execution),
    body: resolveExecutionNotificationBody(execution),
    urgency: completed ? 'normal' : 'attention',
  }
}

function resolveExecutionNotificationTitle(
  execution: Pick<ExecutionRecord, 'summary' | 'status'>
): string {
  const summary = normalizeNotificationText(execution.summary)
  if (summary) return summary
  return execution.status === 'completed'
    ? DefaultCompletedExecutionNotificationTitle
    : DefaultAttentionExecutionNotificationTitle
}

function resolveExecutionNotificationBody(
  execution: Pick<ExecutionRecord, 'events' | 'summary' | 'error'>
): string {
  const assistantSummary = resolveLatestAssistantOutputSummary(execution.events)
  const error = normalizeNotificationText(execution.error ?? '')
  if (assistantSummary && error) return `${assistantSummary}: ${error}`
  if (assistantSummary) return assistantSummary
  if (error) return error
  return normalizeNotificationText(execution.summary) ?? DefaultCompletedExecutionNotificationTitle
}

function resolveLatestAssistantOutputSummary(
  events: readonly ExecutionEventRecord[]
): Nullable<string> {
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index]
    if (event.kind !== 'assistant-output-captured') continue
    const summary = normalizeNotificationText(event.payload.textSummary)
    if (summary) return summary
  }

  return null
}

function normalizeNotificationText(value: unknown): Nullable<string> {
  if (!isString(value)) return null
  const normalized = value.replace(/\s+/g, ' ').trim()
  return isBlank(normalized) ? null : normalized
}

export { buildExecutionNotificationRequest }
