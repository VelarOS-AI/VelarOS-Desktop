import type { ConversationWorkerThread } from '@velaros-ai/ui/conversation'
import type { ChatMessage } from '@velaros-ai/ui/conversation/contracts'
import { isEmpty } from '@velaros-ai/velaros/core'

import { type MessageKey } from '@/i18n/messages/index'

type WorkerThreadLayoutKind = 'single' | 'two' | 'three' | 'grid'
export type WorkerThreadPanelVariant = 'default' | 'side'

export function shouldExpandWorkerThreadInline(variant?: WorkerThreadPanelVariant): boolean {
  return variant === 'side'
}

export function formatWorkerThreadTarget(thread: ConversationWorkerThread): Nullable<string> {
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

export function getWorkerThreadStatusLabel(
  thread: ConversationWorkerThread,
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
      if (thread.phase === 'researching') return t('status.phaseResearching')
      if (thread.phase === 'executing') return t('status.phaseExecuting')
      if (thread.phase === 'synthesizing') return t('status.phaseSynthesizing')
      if (thread.phase === 'verifying') return t('status.phaseVerifying')
      if (thread.phase === 'requesting-model') return t('status.phaseRequestingModel')
      return t('chat.workerThreadRunning')
  }
}

export function isWorkerThreadActive(thread: Pick<ConversationWorkerThread, 'status'>): boolean {
  return thread.status !== 'completed' && thread.status !== 'failed' && thread.status !== 'aborted'
}

type WorkerThreadSummaryTone = 'running' | 'completed' | 'failed' | 'waiting'

function normalizeSummaryText(value: LooseOptional<string>): Nullable<string> {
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

function getLatestActiveWorkerThreadBlock(
  thread: ConversationWorkerThread
): Nullable<ChatMessage['blocks'][number]> {
  for (let messageIndex = thread.messages.length - 1; messageIndex >= 0; messageIndex -= 1) {
    const message = thread.messages[messageIndex]
    if (!message || message.role !== 'assistant') continue
    // 复用同一 Agent 时详情保留历史，但活动摘要只能描述这次激活。
    // 投影已保留旧消息的原始时间；新任务尚无内容时不能取上次的完成正文。
    if (isWorkerThreadActive(thread) && message.timestamp < thread.startedAt) continue

    for (let blockIndex = message.blocks.length - 1; blockIndex >= 0; blockIndex -= 1) {
      const block = message.blocks[blockIndex]
      if (!block) continue
      if (block.type === 'thinking' && normalizeSummaryText(block.text)) return block
      if (block.type === 'tool-call' && block.isRunning) return block
      if (
        block.type === 'script-execution' &&
        ['writing', 'queued', 'running'].includes(block.status)
      )
        return block
      if (block.type === 'text' && normalizeSummaryText(block.text)) return block
    }
  }

  return null
}

function getActiveWorkerThreadSummaryText(
  thread: ConversationWorkerThread,
  t: (key: MessageKey, params?: Record<string, string | number>) => string
): Nullable<string> {
  const block = getLatestActiveWorkerThreadBlock(thread)

  switch (block?.type) {
    case 'script-execution':
      return block.title || t('chat.workerThreadRunning')
    case 'thinking':
      return t('chat.workerThreadThinking')
    case 'tool-call':
      if (block.toolName === 'tooling:read') return t('chat.workerThreadReadingSkill')
      return t('chat.workerThreadCallingTool', { name: block.toolName })
    case 'text':
      return firstSummarySentence(block.text)
    default:
      return null
  }
}

export function resolveWorkerThreadSummaryTone(
  thread: ConversationWorkerThread
): WorkerThreadSummaryTone {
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

export function getWorkerThreadSummaryText(
  thread: ConversationWorkerThread,
  t: (key: MessageKey, params?: Record<string, string | number>) => string
): string {
  if (thread.status === 'failed' || thread.status === 'aborted') {
    const failureText = getFirstSummaryCandidate([thread.error, thread.summary, thread.output])
    return failureText ? firstSummarySentence(failureText) : getWorkerThreadStatusLabel(thread, t)
  }

  if (isWorkerThreadActive(thread))
    return getActiveWorkerThreadSummaryText(thread, t) ?? getWorkerThreadStatusLabel(thread, t)

  const finalBlock = getLatestActiveWorkerThreadBlock(thread)
  const finalText = getFirstSummaryCandidate([
    thread.summary,
    thread.dag?.latestSummary,
    thread.output,
    finalBlock?.type === 'text' ? finalBlock.text : null,
  ])
  return finalText ? firstSummarySentence(finalText) : getWorkerThreadStatusLabel(thread, t)
}

function formatWorkerThreadList(
  label: string,
  items: readonly string[],
  emptyLabel: string
): string {
  if (isEmpty(items as string[])) return `${label}: ${emptyLabel}`

  return [label, ...items.map((item) => `- ${item}`)].join('\n')
}

function createWorkerThreadInputMessage(
  thread: ConversationWorkerThread,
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
    conversationKind: 'turn-input',
    blocks: [{ type: 'text', text: inputText }],
    timestamp: thread.startedAt,
  }
}

function hasWorkerThreadInputMessage(threadId: string, messages: readonly ChatMessage[]): boolean {
  return messages.some((message) => message.id === `${threadId}:coordinator`)
}

function createWorkerThreadOutputMessage(
  thread: ConversationWorkerThread,
  t: (key: MessageKey, params?: Record<string, string | number>) => string
): ChatMessage {
  const workerText = thread.error
    ? `${t('chat.workerThreadWorkerRole')}: ${t('chat.workerThreadFailed')}\n\n${thread.error}`
    : thread.output?.trim() ||
      thread.dag?.latestSummary?.trim() ||
      thread.summary?.trim() ||
      getWorkerThreadStatusLabel(thread, t)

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

function createWorkerThreadMessages(
  thread: ConversationWorkerThread,
  t: (key: MessageKey, params?: Record<string, string | number>) => string
): ChatMessage[] {
  const inputMessage = createWorkerThreadInputMessage(thread, t)
  if (isWorkerThreadActive(thread) && !thread.output && !thread.error)
    return inputMessage ? [inputMessage] : []
  const outputMessage = createWorkerThreadOutputMessage(thread, t)

  return inputMessage ? [inputMessage, outputMessage] : [outputMessage]
}

export function createWorkerThreadTranscriptMessages(
  thread: ConversationWorkerThread,
  t: (key: MessageKey, params?: Record<string, string | number>) => string
): ChatMessage[] {
  if (isEmpty(thread.messages)) return createWorkerThreadMessages(thread, t)
  const messages = thread.error
    ? [...thread.messages, createWorkerThreadOutputMessage(thread, t)]
    : thread.messages
  if (hasWorkerThreadInputMessage(thread.threadId, messages)) return messages

  const inputMessage = createWorkerThreadInputMessage(thread, t)
  if (!inputMessage) return messages

  return [inputMessage, ...messages]
}

export function resolveWorkerThreadLayoutKind(_count: number): WorkerThreadLayoutKind {
  return 'single'
}
