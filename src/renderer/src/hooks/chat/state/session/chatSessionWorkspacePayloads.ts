import type {
  ChatMessage,
  ChatSessionWorkspacePayloadSnapshot,
  ChatSessionWorkspaceToolResultPayload,
  ContentBlock,
  SerializedMessage,
  TextBlock,
  ToolCallBlock,
} from '@shared/types'
import {
  compactToolInputForModel,
  compactToolResultForDisplay,
  extractSerializationHintsFromToolInput,
  serializeToolResultForModel,
} from '@shared/utils/toolResultSerialization'

import type {
  ChatSession,
  ChatTraceEvent,
  ChatTurnContextSnapshot,
} from '../../runtime/models/chatTypes'

type SessionStorageShape =
  | Omit<ChatSession, 'turnContexts' | 'executionGraph' | 'workerThreads'>
  | ChatSession

function sanitizeSerializedMessageToolInputs(message: SerializedMessage): SerializedMessage {
  if (!message.toolCalls.length) {
    return message
  }

  return {
    ...message,
    toolCalls: message.toolCalls.map((toolCall) => ({
      ...toolCall,
      args: compactToolInputForModel(toolCall.args),
    })),
  }
}

function sanitizeToolCallBlockInput(block: ToolCallBlock): ToolCallBlock {
  return {
    ...block,
    args: compactToolInputForModel(block.args),
  }
}

function sanitizeTraceEventToolInput(event: ChatTraceEvent): ChatTraceEvent {
  if (event.kind !== 'tool-start' || !event.args) {
    return event
  }

  return {
    ...event,
    args: compactToolInputForModel(event.args),
  }
}

function getMessageText(message: ChatMessage): string {
  return message.blocks
    .filter((block): block is TextBlock => block.type === 'text')
    .map((block) => block.text.trim())
    .filter((text) => !text.isBlank)
    .join('\n')
    .trim()
}

function shouldStoreSerializedInWorkspace(message: ChatMessage): boolean {
  if (message.serializedStoredInWorkspace) {
    return true
  }

  if (!message.serialized) {
    return false
  }

  // assistant 消息的 serialized 总是卸载到 workspace 文件，避免会话状态 JSON 膨胀。
  if (message.role === 'assistant') {
    return true
  }

  // user 消息：有附件或 serialized 与明文不同时才卸载。
  if ((message.attachments?.length ?? 0) > 0) {
    return true
  }

  if ((message.serialized.imageAttachments?.length ?? 0) > 0) {
    return true
  }

  const serializedText = message.serialized.textBlocks
    .map((text) => text.trim())
    .filter((text) => !text.isBlank)
    .join('\n')
    .trim()

  return serializedText !== getMessageText(message)
}

function stripToolResultBlock(block: ToolCallBlock): ToolCallBlock {
  const sanitizedBlock = sanitizeToolCallBlockInput(block)

  if (block.isRunning) {
    return sanitizedBlock
  }

  if (
    block.result === undefined &&
    block.serializedResult === undefined &&
    !block.resultStoredInWorkspace
  ) {
    return sanitizedBlock
  }

  return {
    ...sanitizedBlock,
    result: undefined,
    serializedResult: undefined,
    resultStoredInWorkspace: true,
  }
}

function hydrateToolResultBlock(
  block: ToolCallBlock,
  toolResults: Record<string, ChatSessionWorkspaceToolResultPayload>
): ToolCallBlock {
  if (!block.resultStoredInWorkspace) {
    return block
  }

  if (block.result !== undefined || block.serializedResult !== undefined) {
    return {
      ...block,
      resultStoredInWorkspace: undefined,
    }
  }

  if (!(block.toolCallId in toolResults)) {
    return {
      ...block,
      resultStoredInWorkspace: undefined,
    }
  }

  const storedResult = toolResults[block.toolCallId]

  return {
    ...block,
    result: storedResult.displayResult,
    serializedResult: storedResult.serializedResult,
    resultStoredInWorkspace: undefined,
  }
}

function stripToolResultEvent(event: ChatTraceEvent): ChatTraceEvent {
  if (event.kind !== 'tool-finish') {
    return event
  }

  if (event.result === undefined && !event.resultStoredInWorkspace) {
    return event
  }

  return {
    ...event,
    result: undefined,
    resultStoredInWorkspace: true,
  }
}

function hydrateToolResultEvent(
  event: ChatTraceEvent,
  toolResults: Record<string, ChatSessionWorkspaceToolResultPayload>
): ChatTraceEvent {
  if (event.kind !== 'tool-finish' || !event.resultStoredInWorkspace || !event.toolCallId) {
    return event
  }

  if (event.result !== undefined) {
    return {
      ...event,
      resultStoredInWorkspace: undefined,
    }
  }

  if (!(event.toolCallId in toolResults)) {
    return {
      ...event,
      resultStoredInWorkspace: undefined,
    }
  }

  const storedResult = toolResults[event.toolCallId]

  return {
    ...event,
    result: storedResult.displayResult,
    resultStoredInWorkspace: undefined,
  }
}

function stripTurnContextForStorage(context: ChatTurnContextSnapshot): ChatTurnContextSnapshot {
  return {
    ...context,
    clientRequest: null,
    assistantResponse: null,
  }
}

export function sanitizeSessionModelPayloads(session: SessionStorageShape): SessionStorageShape {
  return {
    ...session,
    messages: session.messages.map((message) => ({
      ...message,
      serialized: message.serialized
        ? sanitizeSerializedMessageToolInputs(message.serialized)
        : message.serialized,
      blocks: message.blocks.map(
        (block): ContentBlock =>
          block.type === 'tool-call' ? sanitizeToolCallBlockInput(block) : block
      ),
    })),
    trace: session.trace.map((event) => sanitizeTraceEventToolInput(event)),
  }
}

function buildStoredToolResult(
  result: unknown,
  serializedResult?: string,
  toolInput?: unknown
): ChatSessionWorkspaceToolResultPayload {
  return {
    serializedResult:
      serializedResult ??
      serializeToolResultForModel(result, extractSerializationHintsFromToolInput(toolInput) || undefined),
    displayResult: compactToolResultForDisplay(result),
  }
}

function collectToolResults(
  session: ChatSession
): Record<string, ChatSessionWorkspaceToolResultPayload> {
  const toolResults: Record<string, ChatSessionWorkspaceToolResultPayload> = {}

  session.messages.forEach((message) => {
    message.blocks.forEach((block) => {
      if (block.type !== 'tool-call' || block.result === undefined) {
        return
      }

      toolResults[block.toolCallId] = buildStoredToolResult(
        block.result,
        block.serializedResult,
        block.args
      )
    })
  })

  session.trace.forEach((event) => {
    if (event.kind !== 'tool-finish' || event.result === undefined || !event.toolCallId) {
      return
    }

    if (!(event.toolCallId in toolResults)) {
      toolResults[event.toolCallId] = buildStoredToolResult(event.result)
    }
  })

  return toolResults
}

function collectUserMessages(session: ChatSession): Record<string, SerializedMessage> {
  return Object.fromEntries(
    session.messages.flatMap((message) =>
      message.role === 'user' && shouldStoreSerializedInWorkspace(message) && message.serialized
        ? [[message.id, message.serialized] as const]
        : []
    )
  )
}

function collectAssistantMessages(session: ChatSession): Record<string, SerializedMessage> {
  return Object.fromEntries(
    session.messages.flatMap((message) =>
      message.role === 'assistant' &&
      shouldStoreSerializedInWorkspace(message) &&
      message.serialized
        ? [[message.id, message.serialized] as const]
        : []
    )
  )
}

export function sessionNeedsWorkspacePayloadHydration(session: ChatSession): boolean {
  return (
    session.messages.some(
      (message) =>
        (message.serializedStoredInWorkspace && !message.serialized) ||
        message.blocks.some(
          (block) =>
            block.type === 'tool-call' &&
            block.resultStoredInWorkspace &&
            block.result === undefined
        )
    ) ||
    session.trace.some(
      (event) =>
        event.kind === 'tool-finish' && event.resultStoredInWorkspace && event.result === undefined
    )
  )
}

export function buildSessionWorkspacePayloadFingerprint(session: ChatSession): string {
  const serializedMessageIds = session.messages
    .flatMap((message) =>
      shouldStoreSerializedInWorkspace(message) && message.serialized ? [message.id] : []
    )
    .join(',')
  const toolResultIds = Object.keys(collectToolResults(session)).sort().join(',')

  return `${session.id}|serialized:${serializedMessageIds}|tools:${toolResultIds}`
}

export function buildSessionWorkspacePayloadSnapshot(
  session: ChatSession
): ChatSessionWorkspacePayloadSnapshot {
  return {
    sessionId: session.id,
    userMessages: collectUserMessages(session),
    assistantMessages: collectAssistantMessages(session),
    toolResults: collectToolResults(session),
  }
}

export function stripSessionForStorage(session: SessionStorageShape): SessionStorageShape {
  const messages = session.messages.map((message) => {
    const blocks = message.blocks.map(
      (block): ContentBlock => (block.type === 'tool-call' ? stripToolResultBlock(block) : block)
    )
    const serialized = message.serialized
      ? sanitizeSerializedMessageToolInputs(message.serialized)
      : undefined

    if (shouldStoreSerializedInWorkspace({ ...message, serialized })) {
      return {
        ...message,
        blocks,
        serialized: undefined,
        serializedStoredInWorkspace: true,
      }
    }

    return {
      ...message,
      blocks,
      serialized,
      serializedStoredInWorkspace: undefined,
    }
  })

  const turnContexts =
    'turnContexts' in session && Array.isArray(session.turnContexts)
      ? session.turnContexts.map(stripTurnContextForStorage)
      : undefined

  const {
    workerThreads: _workerThreads,
    executionGraph: _executionGraph,
    ...storedSession
  } = session as ChatSession

  return {
    ...storedSession,
    messages,
    trace: session.trace.map((event) => stripToolResultEvent(sanitizeTraceEventToolInput(event))),
    ...(turnContexts ? { turnContexts } : {}),
  }
}

export function applyWorkspacePayloadSnapshotToSession(
  session: ChatSession,
  snapshot: ChatSessionWorkspacePayloadSnapshot
): ChatSession {
  let didChange = false

  const messages = session.messages.map((message) => {
    let nextMessage = message

    if (message.serializedStoredInWorkspace && !message.serialized) {
      // 按 role 从对应存储桶恢复 serialized
      const serialized =
        message.role === 'assistant'
          ? snapshot.assistantMessages?.[message.id]
          : snapshot.userMessages[message.id]
      nextMessage = {
        ...nextMessage,
        serialized,
        serializedStoredInWorkspace: undefined,
      }
      didChange = true
    } else if (message.serializedStoredInWorkspace && message.serialized) {
      nextMessage = {
        ...nextMessage,
        serializedStoredInWorkspace: undefined,
      }
      didChange = true
    }

    let didChangeBlocks = false
    const nextBlocks = nextMessage.blocks.map((block): ContentBlock => {
      if (block.type !== 'tool-call') {
        return block
      }

      const hydrated = hydrateToolResultBlock(block, snapshot.toolResults)
      if (hydrated !== block) {
        didChange = true
        didChangeBlocks = true
      }
      return hydrated
    })

    if (!didChangeBlocks) {
      return nextMessage
    }

    return {
      ...nextMessage,
      blocks: nextBlocks,
    }
  })

  const trace = session.trace.map((event) => {
    const hydrated = hydrateToolResultEvent(event, snapshot.toolResults)
    if (hydrated !== event) {
      didChange = true
    }
    return hydrated
  })

  return didChange
    ? {
        ...session,
        messages,
        trace,
      }
    : session
}

// ─── 持久化层所需的高阶工具函数 ────────────────────────────────────────────────

/**
 * 为所有不需要 hydration 的 session 构建 workspace payload 快照列表，
 * 供持久化层写入主进程文件。
 */
export function buildPersistableSessionWorkspacePayloads(
  sessions: ChatSession[]
): ChatSessionWorkspacePayloadSnapshot[] {
  return sessions
    .filter((session) => !sessionNeedsWorkspacePayloadHydration(session))
    .map((session) => buildSessionWorkspacePayloadSnapshot(session))
}

/**
 * 构建所有 session 的 workspace payload 状态指纹，
 * 用于去重写入（仅在内容变化时才写盘）。
 */
export function buildSessionWorkspacePayloadStateFingerprint(sessions: ChatSession[]): string {
  return sessions
    .filter((session) => !sessionNeedsWorkspacePayloadHydration(session))
    .map((session) => buildSessionWorkspacePayloadFingerprint(session))
    .join('||')
}

/** 将 workspace payload 快照应用到 session（从磁盘恢复大体积数据）。 */
export function hydrateSessionWorkspacePayload(
  session: ChatSession,
  snapshot: ChatSessionWorkspacePayloadSnapshot
): ChatSession {
  return applyWorkspacePayloadSnapshotToSession(session, snapshot)
}

/** 判断 session 是否有待 hydration 的 workspace payload。 */
export function hasPendingSessionWorkspacePayloadHydration(session: ChatSession): boolean {
  return sessionNeedsWorkspacePayloadHydration(session)
}
