import { isEmpty } from '@velaros/core'
import type { ChatMessage } from '@velaros/core/types'

import type { ChatWorkerThread } from '@hooks/chat'
import type { MessageKey } from '@/i18n'

export type WorkerThreadLayoutKind = 'single' | 'two' | 'three' | 'grid'
export type WorkerThreadPanelVariant = 'default' | 'side'

export function shouldExpandWorkerThreadInline(variant?: WorkerThreadPanelVariant): boolean {
  return variant === 'side'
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
  // 自定义 agent 优先展示友好名字（后端注入），退回子 Agent 类型 id。
  const kindLabel = thread.customAgentName?.trim() || thread.subagentType?.trim() || null
  const parts = [
    kindLabel,
    thread.mode === 'async' ? 'async' : null,
    thread.model?.trim() || null,
  ].filter((value): value is string => !!value)

  return isEmpty(parts) ? null : parts.join(' · ')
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

export function isWorkerThreadActive(thread: Pick<ChatWorkerThread, 'status'>): boolean {
  return thread.status !== 'completed' && thread.status !== 'failed' && thread.status !== 'aborted'
}

export function isWorkerThreadGroupProcessed<T extends Pick<ChatWorkerThread, 'status'>>(
  threads: readonly T[]
): boolean {
  return threads.length > 0 && threads.every((thread) => !isWorkerThreadActive(thread))
}

export type WorkerThreadSummaryTone = 'running' | 'completed' | 'failed' | 'waiting'

function normalizeSummaryText(value: Nullable<string> | undefined): Nullable<string> {
  const normalized = value?.replace(/\s+/gu, ' ').trim()
  return normalized ? normalized : null
}

function firstSummarySentence(value: string): string {
  const sentenceMatch = value.match(/^(.+?[.!?。！？])(?:\s|$)/u)
  const sentence = sentenceMatch?.[1]?.trim() || value

  return sentence.length > 140 ? `${sentence.slice(0, 137).trimEnd()}...` : sentence
}

function getFirstSummaryCandidate(values: Array<Nullable<string> | undefined>): Nullable<string> {
  for (const value of values) {
    const normalized = normalizeSummaryText(value)
    if (normalized) return normalized
  }

  return null
}

function getLatestActiveWorkerThreadBlock(thread: ChatWorkerThread): Nullable<ChatMessage['blocks'][number]> {
  for (let messageIndex = thread.messages.length - 1; messageIndex >= 0; messageIndex -= 1) {
    const message = thread.messages[messageIndex]
    if (!message || message.role !== 'assistant') continue

    for (let blockIndex = message.blocks.length - 1; blockIndex >= 0; blockIndex -= 1) {
      const block = message.blocks[blockIndex]
      if (!block) continue
      if (block.type === 'thinking' && normalizeSummaryText(block.text)) return block
      if (block.type === 'tool-call' && block.isRunning) return block
      if (block.type === 'text' && normalizeSummaryText(block.text)) return block
    }
  }

  return null
}

function getActiveWorkerThreadSummaryText(
  thread: ChatWorkerThread,
  t: (key: MessageKey, params?: Record<string, string | number>) => string
): Nullable<string> {
  const block = getLatestActiveWorkerThreadBlock(thread)

  switch (block?.type) {
    case 'thinking':
      return t('chat.workerThreadThinking')
    case 'tool-call':
      if (block.toolName === 'tool_read') return t('chat.workerThreadReadingSkill')
      return t('chat.workerThreadCallingTool', { name: block.toolName })
    case 'text':
      return firstSummarySentence(block.text)
    default:
      return null
  }
}

export function resolveWorkerThreadSummaryTone(thread: ChatWorkerThread): WorkerThreadSummaryTone {
  switch (thread.status) {
    case 'completed':
      return 'completed'
    case 'failed':
    case 'aborted':
      return 'failed'
    case 'awaiting_confirmation':
    case 'awaiting_input':
    case 'pending':
      return 'waiting'
    default:
      return 'running'
  }
}

export function getWorkerThreadSummaryLabel(
  thread: ChatWorkerThread,
  t: (key: MessageKey, params?: Record<string, string | number>) => string
): string {
  return isWorkerThreadActive(thread)
    ? t('chat.workerThreadCurrentAction')
    : t('chat.workerThreadResultSummary')
}

export function getWorkerThreadSummaryText(
  thread: ChatWorkerThread,
  t: (key: MessageKey, params?: Record<string, string | number>) => string
): string {
  if (thread.status === 'failed' || thread.status === 'aborted') {
    const failureText = getFirstSummaryCandidate([thread.error, thread.summary, thread.output])
    return failureText ? firstSummarySentence(failureText) : t('chat.workerThreadWaitingForOutput')
  }

  if (isWorkerThreadActive(thread)) return (
    getActiveWorkerThreadSummaryText(thread, t) ??
    getFirstSummaryCandidate([
      thread.dag?.latestSummary,
      thread.phase,
      thread.summary,
      thread.output,
    ]) ??
    t('chat.workerThreadWaitingForOutput')
  )

  const finalText = getFirstSummaryCandidate([thread.summary, thread.dag?.latestSummary, thread.output])
  return finalText ? firstSummarySentence(finalText) : t('chat.workerThreadWaitingForOutput')
}

function formatWorkerThreadList(
  label: string,
  items: readonly string[],
  emptyLabel: string
): string {
  if (isEmpty((items as string[]))) return `${label}: ${emptyLabel}`

  return [label, ...items.map((item) => `- ${item}`)].join('\n')
}

function createWorkerThreadInputMessage(
  thread: ChatWorkerThread,
  t: (key: MessageKey, params?: Record<string, string | number>) => string
): Nullable<ChatMessage> {
  const dag = thread.dag
  const taskInput = thread.input?.trim() || thread.title.trim()
  const inputText = [
    taskInput,
    dag && !isEmpty(dag.inputs)
      ? formatWorkerThreadList(
          t('chat.workerThreadInputs'),
          dag.inputs,
          t('chat.workerThreadNoItems')
        )
      : null,
  ]
    .filter((line): line is string => !!line)
    .join('\n\n')

  if (!inputText) return null

  return {
    id: `${thread.threadId}:coordinator`,
    role: 'user',
    blocks: [{ type: 'text', text: inputText }],
    timestamp: thread.startedAt,
  }
}

function hasWorkerThreadInputMessage(
  threadId: string,
  messages: readonly ChatMessage[]
): boolean {
  return messages.some((message) => message.id === `${threadId}:coordinator`)
}

function createWorkerThreadOutputMessage(
  thread: ChatWorkerThread,
  t: (key: MessageKey, params?: Record<string, string | number>) => string
): ChatMessage {
  const workerText = thread.error
    ? `${t('chat.workerThreadWorkerRole')}: ${t('chat.workerThreadFailed')}\n\n${thread.error}`
    : thread.output?.trim() ||
      thread.dag?.latestSummary?.trim() ||
      thread.summary?.trim() ||
      t('chat.workerThreadWaitingForOutput')

  return {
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
  }
}

export function createWorkerThreadMessages(
  thread: ChatWorkerThread,
  t: (key: MessageKey, params?: Record<string, string | number>) => string
): ChatMessage[] {
  const inputMessage = createWorkerThreadInputMessage(thread, t)
  const outputMessage = createWorkerThreadOutputMessage(thread, t)

  return inputMessage ? [inputMessage, outputMessage] : [outputMessage]
}

export function createWorkerThreadTranscriptMessages(
  thread: ChatWorkerThread,
  t: (key: MessageKey, params?: Record<string, string | number>) => string
): ChatMessage[] {
  if (isEmpty(thread.messages)) return createWorkerThreadMessages(thread, t)
  if (hasWorkerThreadInputMessage(thread.threadId, thread.messages)) return thread.messages

  const inputMessage = createWorkerThreadInputMessage(thread, t)
  if (!inputMessage) return thread.messages

  return [
    inputMessage,
    ...thread.messages,
  ]
}

export function resolveWorkerThreadLayoutKind(_count: number): WorkerThreadLayoutKind {
  return 'single'
}

export function formatWorkerThreadDagList(items: readonly string[], emptyLabel: string): string {
  return !isEmpty(items) ? items.join(', ') : emptyLabel
}
