import type {
  CapabilityAutoApprovalNotice,
  ChatMessage,
  ContentBlock,
  StreamWorkerThreadChatEvent,
  StreamWorkerThreadPayload,
  SystemToolInstallSuggestion,
  TextBlock,
  ThinkingBlock,
  ToolCallBlock,
  UserActionCard,
  WorkspaceAutoApprovalNotice,
  WorkspaceSwitchSuggestion,
} from '@velaros/core/types'
import {
  extractSerializationHintsFromToolInput,
  serializeToolResultForModel,
} from '@velaros/core/utils/toolResultSerialization'

import type { ChatSession, ChatWorkerThread } from '@hooks/chat'

const WorkerThreadOutputMaxChars = 8000
const WorkerThreadOutputTruncatedSuffix = '\n...'
const WorkerThreadReconnectStatusPattern =
  /^(?:重连中 \d+\/\d+|等待网络恢复 · 第 \d+ 次重连)$/u

function resolveWorkerThreadActivationId(payload: StreamWorkerThreadPayload): string {
  return payload.activationId?.trim() || payload.threadId
}

function resolveStoredWorkerThreadActivationId(thread: ChatWorkerThread): string {
  return thread.activationId?.trim() || thread.threadId
}

function limitWorkerThreadOutput(value: Nullable<string>): Nullable<string> {
  if (!isPresent(value) || value.length <= WorkerThreadOutputMaxChars) return value

  return `${value.slice(0, WorkerThreadOutputMaxChars - WorkerThreadOutputTruncatedSuffix.length).trimEnd()}${WorkerThreadOutputTruncatedSuffix}`
}

function limitToolProgress(value: string): string {
  if (value.length <= WorkerThreadOutputMaxChars) return value

  return `${value.slice(0, WorkerThreadOutputMaxChars - WorkerThreadOutputTruncatedSuffix.length).trimEnd()}${WorkerThreadOutputTruncatedSuffix}`
}

function formatWorkerThreadRuntimeState(
  event: Extract<StreamWorkerThreadChatEvent, { type: 'runtime-state' }>
): Nullable<string> {
  if (event.payload.kind !== 'reconnecting') return null

  const attempt = event.payload.attempt ?? 1
  if (isPresent(event.payload.maxAttempts)) return `重连中 ${attempt}/${event.payload.maxAttempts}`

  return `等待网络恢复 · 第 ${attempt} 次重连`
}

function nextWorkerMessageId(
  messageScopeId: string,
  role: ChatMessage['role'],
  messages: readonly ChatMessage[]
): string {
  return `${messageScopeId}:${role}:${messages.length + 1}`
}

function createWorkerMessage(
  messageScopeId: string,
  role: ChatMessage['role'],
  blocks: ContentBlock[],
  timestamp: number,
  messages: readonly ChatMessage[]
): ChatMessage {
  return {
    id: nextWorkerMessageId(messageScopeId, role, messages),
    role,
    blocks,
    timestamp,
  }
}

function replaceLastMessage(messages: ChatMessage[], nextMessage: ChatMessage): ChatMessage[] {
  return [...messages.slice(0, -1), nextMessage]
}

function appendAssistantBlock(
  messages: ChatMessage[],
  messageScopeId: string,
  block: ContentBlock,
  timestamp: number
): ChatMessage[] {
  const last = messages[messages.length - 1]

  if (last?.role === 'assistant') return replaceLastMessage(messages, {
      ...last,
      blocks: [...last.blocks, block],
      timestamp,
    })

  return [...messages, createWorkerMessage(messageScopeId, 'assistant', [block], timestamp, messages)]
}

function appendTextDelta(
  messages: ChatMessage[],
  messageScopeId: string,
  text: string,
  timestamp: number
): ChatMessage[] {
  if (!text) return messages

  const last = messages[messages.length - 1]
  const lastBlock = last?.blocks[last.blocks.length - 1]

  if (last?.role === 'assistant' && lastBlock?.type === 'text') return replaceLastMessage(messages, {
      ...last,
      blocks: [
        ...last.blocks.slice(0, -1),
        {
          ...lastBlock,
          text: `${lastBlock.text}${text}`,
        } satisfies TextBlock,
      ],
      timestamp,
    })

  return appendAssistantBlock(messages, messageScopeId, { type: 'text', text }, timestamp)
}

function replaceAssistantText(
  messages: ChatMessage[],
  threadId: string,
  text: string,
  timestamp: number,
  tone: TextBlock['tone'] = 'default'
): ChatMessage[] {
  if (!text) return messages

  const last = messages[messages.length - 1]
  if (last?.role !== 'assistant') return appendAssistantBlock(messages, threadId, { type: 'text', text, tone }, timestamp)

  const firstTextIndex = last.blocks.findIndex((block) => block.type === 'text')
  if (firstTextIndex < 0) return replaceLastMessage(messages, {
      ...last,
      blocks: [{ type: 'text', text, tone }, ...last.blocks],
      timestamp,
    })

  return replaceLastMessage(messages, {
    ...last,
    blocks: last.blocks.map((block, index) => {
      if (index !== firstTextIndex) return block
      const textBlock = block as TextBlock
      return { ...textBlock, text, tone } satisfies TextBlock
    }),
    timestamp,
  })
}

function appendReasoningDelta(
  messages: ChatMessage[],
  threadId: string,
  event: Extract<StreamWorkerThreadChatEvent, { type: 'reasoning-delta' }>,
  timestamp: number
): ChatMessage[] {
  const last = messages[messages.length - 1]
  const lastBlock = last?.blocks[last.blocks.length - 1]

  if (last?.role === 'assistant' && lastBlock?.type === 'thinking') return replaceLastMessage(messages, {
      ...last,
      blocks: [
        ...last.blocks.slice(0, -1),
        {
          ...lastBlock,
          streamId: lastBlock.streamId ?? event.id,
          text: `${lastBlock.text}${event.text}`,
        } satisfies ThinkingBlock,
      ],
      timestamp,
    })

  return appendAssistantBlock(
    messages,
    threadId,
    { type: 'thinking', text: event.text, streamId: event.id },
    timestamp
  )
}

function upsertRuntimeStateMessage(
  messages: ChatMessage[],
  threadId: string,
  event: Extract<StreamWorkerThreadChatEvent, { type: 'runtime-state' }>,
  timestamp: number
): ChatMessage[] {
  const text = formatWorkerThreadRuntimeState(event)
  if (!text) return messages

  const last = messages[messages.length - 1]
  const lastBlock = last?.blocks[last.blocks.length - 1]

  if (
    last?.role === 'assistant' &&
    lastBlock?.type === 'text' &&
    WorkerThreadReconnectStatusPattern.test(lastBlock.text)
  ) return replaceLastMessage(messages, {
      ...last,
      blocks: [
        ...last.blocks.slice(0, -1),
        {
          ...lastBlock,
          text,
        } satisfies TextBlock,
      ],
      timestamp,
    })

  return appendAssistantBlock(messages, threadId, { type: 'text', text }, timestamp)
}

function hasToolCall(messages: readonly ChatMessage[], toolCallId: string): boolean {
  return messages.some((message) =>
    message.blocks.some((block) => block.type === 'tool-call' && block.toolCallId === toolCallId)
  )
}

function appendToolCall(
  messages: ChatMessage[],
  threadId: string,
  event: Extract<StreamWorkerThreadChatEvent, { type: 'tool-start' }>,
  timestamp: number
): ChatMessage[] {
  if (hasToolCall(messages, event.toolCallId)) return messages

  return appendAssistantBlock(
    messages,
    threadId,
    {
      type: 'tool-call',
      toolCallId: event.toolCallId,
      toolName: event.toolName,
      args: event.args,
      categoryId: event.categoryId,
      isRunning: true,
      startedAt: timestamp,
    },
    timestamp
  )
}

function applyToolProgress(
  messages: ChatMessage[],
  event: Extract<StreamWorkerThreadChatEvent, { type: 'tool-progress' }>
): ChatMessage[] {
  if (!event.chunk) return messages
  let changed = false

  const nextMessages = messages.map((message) => {
    let messageChanged = false
    const blocks = message.blocks.map((block): ContentBlock => {
      if (block.type !== 'tool-call' || block.toolCallId !== event.toolCallId) return block

      messageChanged = true
      changed = true
      return {
        ...block,
        progress: limitToolProgress(`${block.progress ?? ''}${event.chunk}`),
      } satisfies ToolCallBlock
    })

    return messageChanged ? { ...message, blocks } : message
  })

  return changed ? nextMessages : messages
}

function applyToolMetadata(
  messages: ChatMessage[],
  event: Extract<StreamWorkerThreadChatEvent, { type: 'tool-metadata' }>
): ChatMessage[] {
  const title = event.title?.trim()
  const metadata = event.metadata
  if (!title && !metadata) return messages
  let changed = false

  const nextMessages = messages.map((message) => {
    let messageChanged = false
    const blocks = message.blocks.map((block): ContentBlock => {
      if (block.type !== 'tool-call' || block.toolCallId !== event.toolCallId) return block

      messageChanged = true
      changed = true
      return {
        ...block,
        title: title || block.title,
        metadata: metadata ?? block.metadata,
      } satisfies ToolCallBlock
    })

    return messageChanged ? { ...message, blocks } : message
  })

  return changed ? nextMessages : messages
}

function applyToolResult(
  messages: ChatMessage[],
  event: Extract<StreamWorkerThreadChatEvent, { type: 'tool-done' }>,
  timestamp: number
): ChatMessage[] {
  return messages.map((message) => ({
    ...message,
    blocks: message.blocks.map((block): ContentBlock => {
      if (block.type !== 'tool-call' || block.toolCallId !== event.toolCallId) return block

      return {
        ...block,
        result: event.result,
        serializedResult: serializeToolResultForModel(
          event.result,
          extractSerializationHintsFromToolInput(block.args) || undefined
        ),
        error: event.error,
        effects: event.effects,
        isRunning: false,
        finishedAt: timestamp,
      } satisfies ToolCallBlock
    }),
  }))
}

function hasNoticeBlock(
  messages: readonly ChatMessage[],
  predicate: (block: ContentBlock) => boolean
): boolean {
  return messages.some((message) => message.blocks.some(predicate))
}

function appendNotice(
  messages: ChatMessage[],
  threadId: string,
  event: Extract<StreamWorkerThreadChatEvent, { type: 'notice' }>,
  timestamp: number
): ChatMessage[] {
  const payload = event.payload
  const id = payload && isObject(payload) && isString((payload as { id?: unknown }).id)
    ? (payload as { id: string }).id
    : null
  if (!id) return messages

  switch (event.kind) {
    case 'capability-auto-approval':
      return hasNoticeBlock(
        messages,
        (block) => block.type === 'capability-auto-approval' && block.notice.id === id
      )
        ? messages
        : appendAssistantBlock(
            messages,
            threadId,
            { type: 'capability-auto-approval', notice: payload as CapabilityAutoApprovalNotice },
            timestamp
          )
    case 'user-action-card':
      return hasNoticeBlock(
        messages,
        (block) => block.type === 'user-action-card' && block.card.id === id
      )
        ? messages
        : appendAssistantBlock(
            messages,
            threadId,
            { type: 'user-action-card', card: payload as UserActionCard },
            timestamp
          )
    case 'workspace-switch':
      return hasNoticeBlock(
        messages,
        (block) => block.type === 'workspace-switch-suggestion' && block.suggestion.id === id
      )
        ? messages
        : appendAssistantBlock(
            messages,
            threadId,
            { type: 'workspace-switch-suggestion', suggestion: payload as WorkspaceSwitchSuggestion },
            timestamp
          )
    case 'system-tool-install':
      return hasNoticeBlock(
        messages,
        (block) => block.type === 'system-tool-install-suggestion' && block.suggestion.id === id
      )
        ? messages
        : appendAssistantBlock(
            messages,
            threadId,
            {
              type: 'system-tool-install-suggestion',
              suggestion: payload as SystemToolInstallSuggestion,
            },
            timestamp
          )
    case 'workspace-auto-approval':
      return hasNoticeBlock(
        messages,
        (block) => block.type === 'workspace-auto-approval' && block.notice.id === id
      )
        ? messages
        : appendAssistantBlock(
            messages,
            threadId,
            { type: 'workspace-auto-approval', notice: payload as WorkspaceAutoApprovalNotice },
            timestamp
          )
    default:
      return messages
  }
}

function applyChatEventToMessages(
  messages: ChatMessage[],
  threadId: string,
  event: StreamWorkerThreadChatEvent,
  timestamp: number
): ChatMessage[] {
  switch (event.type) {
    case 'runtime-state':
      return upsertRuntimeStateMessage(messages, threadId, event, timestamp)
    case 'reasoning-delta':
      return appendReasoningDelta(messages, threadId, event, timestamp)
    case 'tool-start':
      return appendToolCall(messages, threadId, event, timestamp)
    case 'tool-progress':
      return applyToolProgress(messages, event)
    case 'tool-metadata':
      return applyToolMetadata(messages, event)
    case 'tool-done':
      return applyToolResult(messages, event, timestamp)
    case 'notice':
      return appendNotice(messages, threadId, event, timestamp)
  }
}

function applyWorkerThreadPayloadToMessages(
  thread: ChatWorkerThread,
  payload: StreamWorkerThreadPayload
): ChatWorkerThread {
  let messages = thread.messages
  const messageScopeId = resolveStoredWorkerThreadActivationId(thread)

  if (payload.chatEvent) {
    messages = applyChatEventToMessages(
      messages,
      messageScopeId,
      payload.chatEvent,
      payload.timestamp
    )
  } else if (payload.text && payload.event === 'delta') {
    messages = appendTextDelta(messages, messageScopeId, payload.text, payload.timestamp)
  } else if (payload.text && payload.event !== 'status') {
    messages = replaceAssistantText(
      messages,
      messageScopeId,
      payload.text,
      payload.timestamp,
      payload.error ? 'error' : 'default'
    )
  } else if (payload.error) {
    messages = appendAssistantBlock(
      messages,
      messageScopeId,
      { type: 'text', text: payload.error, tone: 'error' },
      payload.timestamp
    )
  }

  return {
    ...thread,
    messages,
  }
}

function createWorkerThread(payload: StreamWorkerThreadPayload): ChatWorkerThread {
  const thread = {
    threadId: payload.threadId,
    activationId: resolveWorkerThreadActivationId(payload),
    taskId: (toNullable(payload.taskId)),
    nodeId: (toNullable(payload.nodeId)),
    title: payload.title,
    agentName: (toNullable(payload.agentName)),
    roleId: (toNullable(payload.roleId)),
    phase: (toNullable(payload.phase)),
    status: (toNullable(payload.status)),
    workspaceTarget: (toNullable(payload.workspaceTarget)),
    dag: (toNullable(payload.dag)),
    subagentType: (toNullable(payload.subagentType)),
    mode: (toNullable(payload.mode)),
    model: (toNullable(payload.model)),
    startedAt: payload.timestamp,
    updatedAt: payload.timestamp,
    input: toNullable(payload.input),
    output: limitWorkerThreadOutput((toNullable(payload.text))),
    summary: (toNullable(payload.summary ?? payload.result?.summary)),
    error: (toNullable(payload.error)),
    messages: [],
  }

  return applyWorkerThreadPayloadToMessages(thread, payload)
}

function mergeWorkerThread(
  existing: ChatWorkerThread,
  payload: StreamWorkerThreadPayload
): ChatWorkerThread {
  const nextOutput =
    payload.event === 'delta'
      ? limitWorkerThreadOutput(
          existing.output?.endsWith(WorkerThreadOutputTruncatedSuffix)
            ? existing.output
            : `${existing.output ?? ''}${payload.text ?? ''}`
        )
      : limitWorkerThreadOutput(payload.text ?? existing.output)

  const merged = {
    ...existing,
    activationId: payload.activationId ?? existing.activationId,
    taskId: payload.taskId ?? existing.taskId,
    nodeId: payload.nodeId ?? existing.nodeId,
    title: payload.title || existing.title,
    agentName: payload.agentName ?? existing.agentName,
    roleId: payload.roleId ?? existing.roleId,
    phase: payload.phase ?? existing.phase,
    status: payload.status ?? existing.status,
    workspaceTarget: payload.workspaceTarget ?? existing.workspaceTarget,
    dag: payload.dag ?? existing.dag,
    subagentType: payload.subagentType ?? existing.subagentType,
    mode: payload.mode ?? existing.mode,
    model: payload.model ?? existing.model,
    updatedAt: payload.timestamp,
    input: payload.input ?? existing.input,
    output: nextOutput,
    summary: payload.summary ?? payload.result?.summary ?? existing.summary,
    error: payload.error ?? existing.error,
  }

  return applyWorkerThreadPayloadToMessages(merged, payload)
}

export function applyWorkerThreadEventToSession(
  session: ChatSession,
  payload: StreamWorkerThreadPayload
): ChatSession {
  const activationId = resolveWorkerThreadActivationId(payload)
  const existingIndex = session.workerThreads.findIndex(
    (thread) => resolveStoredWorkerThreadActivationId(thread) === activationId
  )
  const workerThreads =
    existingIndex >= 0
      ? session.workerThreads.map((thread, index) =>
          index === existingIndex ? mergeWorkerThread(thread, payload) : thread
        )
      : [...session.workerThreads, createWorkerThread(payload)]

  return {
    ...session,
    workerThreads,
    updatedAt: Math.max(session.updatedAt, payload.timestamp),
  }
}
