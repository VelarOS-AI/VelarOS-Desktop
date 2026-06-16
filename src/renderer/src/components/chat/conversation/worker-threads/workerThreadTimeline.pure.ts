import type { ChatMessage } from '@velaros/core/types'

import type { ChatWorkerThread } from '@hooks/chat'

type ToolCallBlock = Extract<ChatMessage['blocks'][number], { type: 'tool-call' }>

export interface WorkerThreadTranscriptPlacement {
  beforeTranscript: ChatWorkerThread[]
  afterMessageId: Map<string, ChatWorkerThread[]>
  afterToolCallId: Map<string, ChatWorkerThread[]>
}

function sortWorkerThreadsByStartTime(threads: readonly ChatWorkerThread[]): ChatWorkerThread[] {
  return [...threads].sort((left, right) => {
    const timestampDelta = left.startedAt - right.startedAt

    if (timestampDelta !== 0) return timestampDelta

    return left.threadId.localeCompare(right.threadId)
  })
}

function readFiniteTimestamp(value: unknown): Nullable<number> {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function readThreadId(value: unknown): Nullable<string> {
  if (!isString(value)) return null

  const threadId = value.trim()

  return threadId.isEmpty ? null : threadId
}

function truncateDispatchTitle(value: string): string {
  return value.length > 80 ? `${value.slice(0, 77).trimEnd()}...` : value
}

function readDispatchArg(args: Record<string, unknown>, key: string): Nullable<string> {
  return readThreadId(args[key])
}

function readDispatchMode(value: unknown): Nullable<ChatWorkerThread['mode']> {
  return value === 'async' || value === 'sync' ? value : null
}

function createPendingWorkerThreadFromDispatchToolCall(
  message: ChatMessage,
  block: ToolCallBlock
): Nullable<ChatWorkerThread> {
  if (block.toolName !== 'dispatch_agent' || !block.isRunning) return null

  const args = isRecord(block.args) ? block.args : {}
  const prompt = readDispatchArg(args, 'prompt')
  const description = readDispatchArg(args, 'description')
  const title = truncateDispatchTitle(description ?? prompt ?? 'Sub-agent run')
  const startedAt = readFiniteTimestamp(block.startedAt) ?? message.timestamp

  return {
    threadId: readDispatchArg(args, 'thread_id') ?? `dispatch:${block.toolCallId}`,
    taskId: null,
    nodeId: null,
    title,
    agentName: readDispatchArg(args, 'agent_name'),
    roleId: null,
    phase: null,
    status: 'pending',
    workspaceTarget: null,
    dag: null,
    subagentType: readDispatchArg(args, 'subagent_type'),
    mode: readDispatchMode(args.mode),
    model: readDispatchArg(args, 'model'),
    startedAt,
    updatedAt: startedAt,
    input: prompt ?? description ?? null,
    output: null,
    summary: title,
    error: null,
    messages: [],
  }
}

function collectThreadIdsFromString(value: string, threadIds: Set<string>): void {
  const trimmed = value.trim()
  if (trimmed.isEmpty) return

  const subAgentResultPattern =
    /<subagent-result type="application\/json">\s*([\s\S]*?)\s*<\/subagent-result>/gu
  let match: Nullable<RegExpExecArray>

  while ((match = subAgentResultPattern.exec(trimmed))) {
    if (!match[1]) continue

    try {
      collectThreadIdsFromValue(JSON.parse(match[1]), threadIds)
    } catch {
      // Ignore malformed historical tool payloads and keep the timestamp fallback.
    }
  }

  if (trimmed[0] !== '{' && trimmed[0] !== '[') return

  try {
    collectThreadIdsFromValue(JSON.parse(trimmed), threadIds)
  } catch {
    // Ignore non-JSON textual summaries.
  }
}

function collectThreadIdsFromRecord(value: Record<string, unknown>, threadIds: Set<string>): void {
  const directThreadId =
    readThreadId(value.thread_id) ??
    readThreadId(value.threadId) ??
    readThreadId(value.worker_thread_id) ??
    readThreadId(value.workerThreadId)
  if (directThreadId) {
    threadIds.add(directThreadId)
  }

  for (const directListKey of [
    'thread_ids',
    'threadIds',
    'worker_thread_ids',
    'workerThreadIds',
  ]) {
    const directListValue = value[directListKey]

    if (!isArray(directListValue)) continue

    directListValue.forEach((item) => {
      const threadId = readThreadId(item)

      if (threadId) threadIds.add(threadId)
    })
  }

  for (const nestedKey of [
    'result',
    'data',
    'payload',
    'threads',
    'workerThread',
    'workerThreads',
    'worker_thread',
    'worker_threads',
    'subagents',
    'agents',
  ]) {
    if (nestedKey in value) {
      collectThreadIdsFromValue(value[nestedKey], threadIds)
    }
  }
}

function collectThreadIdsFromValue(value: unknown, threadIds: Set<string>): void {
  if (isString(value)) {
    collectThreadIdsFromString(value, threadIds)
    return
  }

  if (isArray(value)) {
    value.forEach((item) => collectThreadIdsFromValue(item, threadIds))
    return
  }

  if (isRecord(value)) {
    collectThreadIdsFromRecord(value, threadIds)
  }
}

function getDispatchAgentThreadIds(block: ToolCallBlock): Set<string> {
  const threadIds = new Set<string>()

  collectThreadIdsFromValue(block.args, threadIds)
  collectThreadIdsFromValue(block.result, threadIds)
  collectThreadIdsFromValue(block.serializedResult, threadIds)

  return threadIds
}

function findWorkerThreadAnchorToolCallId(
  messages: readonly ChatMessage[],
  thread: ChatWorkerThread
): Nullable<string> {
  let exactToolCallId: Nullable<string> = null
  let exactTimestamp = Number.NEGATIVE_INFINITY
  let futureExactToolCallId: Nullable<string> = null
  let futureExactTimestamp = Number.POSITIVE_INFINITY
  let fallbackToolCallId: Nullable<string> = null
  let fallbackTimestamp = Number.NEGATIVE_INFINITY
  let futureFallbackToolCallId: Nullable<string> = null
  let futureFallbackTimestamp = Number.POSITIVE_INFINITY

  messages.forEach((message) => {
    message.blocks.forEach((block) => {
      if (block.type !== 'tool-call' || block.toolName !== 'dispatch_agent') return

      const anchorTimestamp = readFiniteTimestamp(block.startedAt) ?? message.timestamp

      if (getDispatchAgentThreadIds(block).has(thread.threadId)) {
        if (anchorTimestamp <= thread.startedAt && anchorTimestamp >= exactTimestamp) {
          exactToolCallId = block.toolCallId
          exactTimestamp = anchorTimestamp
        } else if (anchorTimestamp > thread.startedAt && anchorTimestamp < futureExactTimestamp) {
          futureExactToolCallId = block.toolCallId
          futureExactTimestamp = anchorTimestamp
        }
        return
      }

      if (anchorTimestamp > thread.startedAt) {
        if (anchorTimestamp < futureFallbackTimestamp) {
          futureFallbackToolCallId = block.toolCallId
          futureFallbackTimestamp = anchorTimestamp
        }
        return
      }
      if (anchorTimestamp < fallbackTimestamp) return

      fallbackToolCallId = block.toolCallId
      fallbackTimestamp = anchorTimestamp
    })
  })

  return exactToolCallId ?? futureExactToolCallId ?? fallbackToolCallId ?? futureFallbackToolCallId
}

function findWorkerThreadAnchorMessageId(
  messages: readonly ChatMessage[],
  thread: ChatWorkerThread
): Nullable<string> {
  let anchorMessageId: Nullable<string> = null
  let anchorTimestamp = Number.NEGATIVE_INFINITY

  messages.forEach((message) => {
    if (message.timestamp > thread.startedAt) return
    if (message.timestamp < anchorTimestamp) return

    anchorMessageId = message.id
    anchorTimestamp = message.timestamp
  })

  return anchorMessageId
}

function appendPendingDispatchAgentPlaceholders(
  messages: readonly ChatMessage[],
  afterToolCallId: Map<string, ChatWorkerThread[]>
): void {
  messages.forEach((message) => {
    message.blocks.forEach((block) => {
      if (block.type !== 'tool-call' || block.toolName !== 'dispatch_agent') return
      if (afterToolCallId.has(block.toolCallId)) return

      const pendingThread = createPendingWorkerThreadFromDispatchToolCall(message, block)
      if (!pendingThread) return

      afterToolCallId.set(block.toolCallId, [pendingThread])
    })
  })
}

export function groupWorkerThreadsByTranscriptAnchor(
  messages: readonly ChatMessage[],
  threads: readonly ChatWorkerThread[]
): WorkerThreadTranscriptPlacement {
  const beforeTranscript: ChatWorkerThread[] = []
  const afterMessageId = new Map<string, ChatWorkerThread[]>()
  const afterToolCallId = new Map<string, ChatWorkerThread[]>()

  sortWorkerThreadsByStartTime(threads).forEach((thread) => {
    const anchorToolCallId = findWorkerThreadAnchorToolCallId(messages, thread)

    if (anchorToolCallId) {
      const anchoredThreads = afterToolCallId.get(anchorToolCallId)

      if (anchoredThreads) {
        anchoredThreads.push(thread)
        return
      }

      afterToolCallId.set(anchorToolCallId, [thread])
      return
    }

    const anchorMessageId = findWorkerThreadAnchorMessageId(messages, thread)

    if (!anchorMessageId) {
      beforeTranscript.push(thread)
      return
    }

    const anchoredThreads = afterMessageId.get(anchorMessageId)

    if (anchoredThreads) {
      anchoredThreads.push(thread)
      return
    }

    afterMessageId.set(anchorMessageId, [thread])
  })

  appendPendingDispatchAgentPlaceholders(messages, afterToolCallId)

  return { beforeTranscript, afterMessageId, afterToolCallId }
}

export function listWorkerThreadsFromTranscriptPlacement(
  placement: WorkerThreadTranscriptPlacement
): ChatWorkerThread[] {
  const byThreadId = new Map<string, ChatWorkerThread>()
  const appendThreads = (threads: readonly ChatWorkerThread[]): void => {
    threads.forEach((thread) => {
      if (!byThreadId.has(thread.threadId)) {
        byThreadId.set(thread.threadId, thread)
      }
    })
  }

  appendThreads(placement.beforeTranscript)
  placement.afterMessageId.forEach(appendThreads)
  placement.afterToolCallId.forEach(appendThreads)

  return sortWorkerThreadsByStartTime([...byThreadId.values()])
}

export function listWorkerThreadsForTranscriptStage(
  messages: readonly ChatMessage[],
  threads: readonly ChatWorkerThread[]
): ChatWorkerThread[] {
  return listWorkerThreadsFromTranscriptPlacement(
    groupWorkerThreadsByTranscriptAnchor(messages, threads)
  )
}
