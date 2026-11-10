import type { ConversationWorkerThread } from '@velaros-ai/ui/conversation'
import type { ChatMessage } from '@velaros-ai/ui/conversation/contracts'
import { isEmpty } from '@velaros-ai/velaros/core'

import { type MessageKey } from '@/i18n/messages/index'

export type WorkerThreadPanelVariant = 'default' | 'side'

const WorkerThreadPhaseMessageKeys: Partial<
  Record<NonNullable<ConversationWorkerThread['phase']>, MessageKey>
> = {
  researching: 'status.phaseResearching',
  executing: 'status.phaseExecuting',
  synthesizing: 'status.phaseSynthesizing',
  verifying: 'status.phaseVerifying',
  'requesting-model': 'status.phaseRequestingModel',
}

export function shouldExpandWorkerThreadInline(variant?: WorkerThreadPanelVariant): boolean {
  return variant === 'side'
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
      return t(
        (thread.phase && WorkerThreadPhaseMessageKeys[thread.phase]) ?? 'chat.workerThreadRunning'
      )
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
    const failureText = getFirstSummaryCandidate([thread.error, thread.output])
    return failureText ? firstSummarySentence(failureText) : getWorkerThreadStatusLabel(thread, t)
  }

  if (isWorkerThreadActive(thread))
    return getActiveWorkerThreadSummaryText(thread, t) ?? getWorkerThreadStatusLabel(thread, t)

  const finalBlock = getLatestActiveWorkerThreadBlock(thread)
  const finalText = getFirstSummaryCandidate([
    thread.output,
    finalBlock?.type === 'text' ? finalBlock.text : null,
  ])
  return finalText ? firstSummarySentence(finalText) : getWorkerThreadStatusLabel(thread, t)
}

function createWorkerThreadInputMessage(thread: ConversationWorkerThread): Nullable<ChatMessage> {
  const inputText = thread.input?.trim() || thread.title.trim()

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
    : thread.output?.trim() || getWorkerThreadStatusLabel(thread, t)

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
  const inputMessage = createWorkerThreadInputMessage(thread)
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

  const inputMessage = createWorkerThreadInputMessage(thread)
  if (!inputMessage) return messages

  // 复用 Agent 的历史保留原序，新委派输入位于这次激活与旧历史的边界。
  const currentIndex = messages.findIndex((message) => message.timestamp >= thread.startedAt)
  const insertionIndex = currentIndex >= 0 ? currentIndex : messages.length
  return [...messages.slice(0, insertionIndex), inputMessage, ...messages.slice(insertionIndex)]
}
