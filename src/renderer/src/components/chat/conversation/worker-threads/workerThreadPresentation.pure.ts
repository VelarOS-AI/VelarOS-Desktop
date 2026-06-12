import type { ChatMessage } from '@velaros/core/types'

import type { ChatTurnContextSnapshot } from '@hooks/chat'
import type { ChatWorkerThread } from '@hooks/chat'
import type { MessageKey } from '@/i18n'

export type WorkerThreadLayoutKind = 'single' | 'two' | 'three' | 'grid'

const EmptyRuntimeCostContexts: ChatTurnContextSnapshot[] = []

export function getEmptyRuntimeCostContexts(): ChatTurnContextSnapshot[] {
  return EmptyRuntimeCostContexts
}

export function formatWorkerThreadTarget(thread: ChatWorkerThread): Nullable<string> {
  const target = thread.workspaceTarget
  if (!target) return null

  switch (target.kind) {
    case 'project':
    case 'session': {
      const rootPath = target.rootPath?.trim()
      if (!rootPath) return target.kind === 'project' ? 'project' : 'session'

      const parts = rootPath.split(/[\\/]/).filter((value) => !!value)
      return parts[parts.length - 1] ?? rootPath
    }
    case 'browser-site':
      return target.browserUrl?.trim() || 'browser'
    default:
      return 'system'
  }
}

export function formatWorkerThreadKindMeta(thread: ChatWorkerThread): Nullable<string> {
  const parts = [
    thread.subagentType?.trim() || null,
    thread.mode === 'async' ? 'async' : null,
    thread.model?.trim() || null,
  ].filter((value): value is string => !!value)

  return parts.length > 0 ? parts.join(' · ') : null
}

export function getWorkerThreadStatusLabel(
  thread: ChatWorkerThread,
  t: (key: MessageKey, params?: Record<string, string | number>) => string
): string {
  switch (thread.status) {
    case 'completed':
      return t('chat.workerThreadCompleted')
    case 'failed':
      return t('chat.workerThreadFailed')
    case 'aborted':
      return t('chat.workerThreadAborted')
    case 'awaiting_confirmation':
    case 'awaiting_input':
    case 'pending':
      return t('chat.workerThreadPending')
    default:
      return t('chat.workerThreadRunning')
  }
}

export function isWorkerThreadActive(thread: ChatWorkerThread): boolean {
  return thread.status !== 'completed' && thread.status !== 'failed' && thread.status !== 'aborted'
}

function formatWorkerThreadList(
  label: string,
  items: readonly string[],
  emptyLabel: string
): string {
  if ((items as string[]).isEmpty) return `${label}: ${emptyLabel}`

  return [label, ...items.map((item) => `- ${item}`)].join('\n')
}

export function createWorkerThreadMessages(
  thread: ChatWorkerThread,
  t: (key: MessageKey, params?: Record<string, string | number>) => string
): ChatMessage[] {
  const dag = thread.dag
  const dependencyLines =
    dag && !dag.dependencySummaries.isEmpty
      ? dag.dependencySummaries.map((entry) => `${entry.nodeId}: ${entry.summary}`)
      : (dag?.dependencies ?? [])
  const coordinatorText = [
    `${t('chat.workerThreadCoordinatorRole')}: ${thread.title}`,
    thread.summary?.trim() ? thread.summary.trim() : null,
    dag
      ? [
          formatWorkerThreadList(
            t('chat.workerThreadInputs'),
            dag.inputs,
            t('chat.workerThreadNoItems')
          ),
          formatWorkerThreadList(
            t('chat.workerThreadDependencies'),
            dependencyLines,
            t('chat.workerThreadNoItems')
          ),
          formatWorkerThreadList(
            t('chat.workerThreadExpectedOutputs'),
            dag.expectedOutputs,
            t('chat.workerThreadNoItems')
          ),
        ].join('\n\n')
      : null,
  ]
    .filter((line): line is string => !!line)
    .join('\n\n')

  const workerText = thread.error
    ? `${t('chat.workerThreadWorkerRole')}: ${t('chat.workerThreadFailed')}\n\n${thread.error}`
    : thread.output?.trim() ||
      thread.dag?.latestSummary?.trim() ||
      thread.summary?.trim() ||
      t('chat.workerThreadWaitingForOutput')

  return [
    {
      id: `${thread.threadId}:coordinator`,
      role: 'user',
      blocks: [{ type: 'text', text: coordinatorText }],
      timestamp: thread.startedAt,
    },
    {
      id: `${thread.threadId}:worker`,
      role: 'assistant',
      blocks: [
        {
          type: 'text',
          text: workerText,
          tone: thread.error ? 'error' : 'default',
        },
      ],
      timestamp: thread.updatedAt,
    },
  ]
}

export function resolveWorkerThreadLayoutKind(count: number): WorkerThreadLayoutKind {
  switch (count) {
    case 0:
    case 1:
      return 'single'
    case 2:
      return 'two'
    case 3:
      return 'three'
    default:
      return 'grid'
  }
}

export function formatWorkerThreadDagList(items: readonly string[], emptyLabel: string): string {
  return !items.isEmpty ? items.join(', ') : emptyLabel
}
