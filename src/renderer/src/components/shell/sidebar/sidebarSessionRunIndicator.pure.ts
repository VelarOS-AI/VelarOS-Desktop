import { isFiniteNumber } from '@velaros-ai/velaros/core'

import type { ChatSessionInteractionState } from '@/hooks/chat/runtime/models/chatRuntimeLifecycle'
import type { ChatRunStatus } from '@/hooks/chat/runtime/models/chatTypes'

export type SidebarSessionRunIndicatorTone = 'running' | 'blocked' | 'completed' | 'failed'

export interface SidebarSessionRunIndicatorInput {
  interactionState: ChatSessionInteractionState
  runtimeStatus: ChatRunStatus
  lastRunStartedAt: Nullable<number>
  lastRunFinishedAt: Nullable<number>
  updatedAt: number
}

interface SidebarSessionRunIndicator {
  key: string
  occurredAt: number
  tone: SidebarSessionRunIndicatorTone
}

function createIndicator(
  input: SidebarSessionRunIndicatorInput,
  tone: SidebarSessionRunIndicatorTone,
  terminal: boolean
): Nullable<SidebarSessionRunIndicator> {
  const startedAt = input.lastRunStartedAt ?? input.lastRunFinishedAt ?? input.updatedAt
  const occurredAt = terminal
    ? input.lastRunFinishedAt
    : (input.lastRunStartedAt ?? input.updatedAt)
  if (!isFiniteNumber(occurredAt)) return null

  return {
    key: `${startedAt}:${tone}:${terminal ? occurredAt : 'active'}`,
    occurredAt,
    tone,
  }
}

export function resolveSidebarSessionRunIndicator(
  input: SidebarSessionRunIndicatorInput
): Nullable<SidebarSessionRunIndicator> {
  if (
    input.interactionState === 'awaiting-confirmation' ||
    input.interactionState === 'awaiting-input'
  )
    return createIndicator(input, 'blocked', false)

  if (input.interactionState === 'streaming' || input.interactionState === 'running')
    return createIndicator(input, 'running', false)

  if (input.runtimeStatus === 'completed') return createIndicator(input, 'completed', true)
  if (input.runtimeStatus === 'failed' || input.runtimeStatus === 'aborted')
    return createIndicator(input, 'failed', true)

  return null
}

export function shouldShowSidebarSessionRunIndicator(
  indicator: Nullable<SidebarSessionRunIndicator>,
  viewedIndicatorKey: Nullable<string>,
  featureActivatedAt: number,
  currentSessionVisible = false
): boolean {
  if (!indicator) return false
  if (indicator.tone === 'blocked') return true
  if (indicator.key === viewedIndicatorKey || currentSessionVisible) return false

  const terminal = indicator.tone === 'completed' || indicator.tone === 'failed'
  return !terminal || indicator.occurredAt >= featureActivatedAt
}
