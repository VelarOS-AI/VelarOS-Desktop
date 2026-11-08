import type {
  ChatSessionPayloadSnapshot,
  ChatSessionToolResultPayload,
  SerializedMessage,
  TextBlock,
  ToolCallBlock,
} from '@velaros/ipc/protocol'

import { isBlank, isPresent } from '@velaros-ai/velaros/core'

import type { ProductConversationContentBlock } from '@shared/conversation/ProductConversation'
import { serializeToolResult } from '@/utils/chat/toolResultSerialization.utils'

import type { ChatMessage, ChatSession, ChatTraceEvent } from '../../runtime/models/chatTypes'

type ContentBlock = ProductConversationContentBlock

function getMessageText(message: ChatMessage): string {
  return message.blocks
    .filter((block): block is TextBlock => block.type === 'text')
    .map((block) => block.text.trim())
    .filter((text) => !isBlank(text))
    .join('\n')
    .trim()
}

function shouldStoreSerializedInWorkspace(message: ChatMessage): boolean {
  if (message.serializedStoredExternally) return true

  if (!message.serialized) return false

  // assistant 消息的 serialized 总是卸载到 workspace 文件，避免会话状态 JSON 膨胀。
  if (message.role === 'assistant') return true

  // user 消息：有附件或 serialized 与明文不同时才卸载。
  if ((message.attachments?.length ?? 0) > 0) return true

  if ((message.serialized.imageAttachments?.length ?? 0) > 0) return true

  const serializedText = message.serialized.textBlocks
    .map((text) => text.trim())
    .filter((text) => !isBlank(text))
    .join('\n')
    .trim()

  return serializedText !== getMessageText(message)
}

function hydrateToolResultBlock(
  block: ToolCallBlock,
  toolResults: Record<string, ChatSessionToolResultPayload>
): ToolCallBlock {
  if (!block.resultStoredExternally) return block

  if (isPresent(block.result) || isPresent(block.serializedResult))
    return {
      ...block,
      resultStoredExternally: undefined,
    }

  const storedResult = toolResults[block.toolCallId]
  if (!storedResult)
    return {
      ...block,
      resultStoredExternally: undefined,
    }

  return {
    ...block,
    result: storedResult.displayResult,
    serializedResult: storedResult.serializedResult,
    resultStoredExternally: undefined,
  }
}

function hydrateToolResultEvent(
  event: ChatTraceEvent,
  toolResults: Record<string, ChatSessionToolResultPayload>
): ChatTraceEvent {
  if (event.kind !== 'tool-finish' || !event.resultStoredInWorkspace || !event.toolCallId)
    return event

  if (isPresent(event.result))
    return {
      ...event,
      resultStoredInWorkspace: undefined,
    }

  const storedResult = toolResults[event.toolCallId]
  if (!storedResult)
    return {
      ...event,
      resultStoredInWorkspace: undefined,
    }

  return {
    ...event,
    result: storedResult.displayResult,
    resultStoredInWorkspace: undefined,
  }
}

function buildStoredToolResult(
  result: unknown,
  serializedResult?: string
): ChatSessionToolResultPayload {
  return {
    serializedResult: serializedResult ?? serializeToolResult(result),
    displayResult: result,
  }
}

function collectToolResults(
  scope: Pick<ChatSession, 'messages' | 'trace'>
): Record<string, ChatSessionToolResultPayload> {
  const toolResults: Record<string, ChatSessionToolResultPayload> = {}

  scope.messages.forEach((message) => {
    message.blocks.forEach((block) => {
      if (block.type !== 'tool-call' || !isPresent(block.result)) return

      toolResults[block.toolCallId] = buildStoredToolResult(block.result, block.serializedResult)
    })
  })

  scope.trace.forEach((event) => {
    if (event.kind !== 'tool-finish' || !isPresent(event.result) || !event.toolCallId) return

    if (!toolResults[event.toolCallId]) {
      toolResults[event.toolCallId] = buildStoredToolResult(event.result)
    }
  })

  return toolResults
}

function collectUserMessages(
  scope: Pick<ChatSession, 'messages'>
): Record<string, SerializedMessage> {
  return Object.fromEntries(
    scope.messages.flatMap((message) =>
      message.role === 'user' && shouldStoreSerializedInWorkspace(message) && message.serialized
        ? [[message.id, message.serialized] as const]
        : []
    )
  )
}

function collectAssistantMessages(
  scope: Pick<ChatSession, 'messages'>
): Record<string, SerializedMessage> {
  return Object.fromEntries(
    scope.messages.flatMap((message) =>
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
        (message.serializedStoredExternally && !message.serialized) ||
        message.blocks.some(
          (block) =>
            block.type === 'tool-call' && !!block.resultStoredExternally && !isPresent(block.result)
        )
    ) ||
    session.trace.some(
      (event) =>
        event.kind === 'tool-finish' && event.resultStoredInWorkspace && !isPresent(event.result)
    )
  )
}

function buildSessionWorkspacePayloadFingerprint(session: ChatSession): string {
  const serializedMessageIds = session.messages
    .flatMap((message) =>
      shouldStoreSerializedInWorkspace(message) && message.serialized ? [message.id] : []
    )
    .join(',')
  const toolResultIds = Object.keys(collectToolResults(session)).toSorted().join(',')
  return `${session.id}|serialized:${serializedMessageIds}|tools:${toolResultIds}`
}

export function buildSessionWorkspacePayloadSnapshot(
  session: ChatSession
): ChatSessionPayloadSnapshot {
  return {
    sessionId: session.id,
    userMessages: collectUserMessages(session),
    assistantMessages: collectAssistantMessages(session),
    toolResults: collectToolResults(session),
  }
}

export function applyWorkspacePayloadSnapshotToSession(
  session: ChatSession,
  snapshot: ChatSessionPayloadSnapshot
): ChatSession {
  let didChange = false

  const messages = session.messages.map((message) => {
    let nextMessage = message

    if (message.serializedStoredExternally && !message.serialized) {
      // 按 role 从对应存储桶恢复 serialized
      const serialized =
        message.role === 'assistant'
          ? snapshot.assistantMessages?.[message.id]
          : snapshot.userMessages[message.id]
      nextMessage = {
        ...nextMessage,
        serialized,
        serializedStoredExternally: undefined,
      }
      didChange = true
    } else if (message.serializedStoredExternally && message.serialized) {
      nextMessage = {
        ...nextMessage,
        serializedStoredExternally: undefined,
      }
      didChange = true
    }

    let didChangeBlocks = false
    const nextBlocks = nextMessage.blocks.map((block): ContentBlock => {
      if (block.type !== 'tool-call') return block

      const hydrated = hydrateToolResultBlock(block, snapshot.toolResults)
      if (hydrated !== block) {
        didChange = true
        didChangeBlocks = true
      }
      return hydrated
    })

    if (!didChangeBlocks) return nextMessage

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

  return didChange ? { ...session, messages, trace } : session
}

// ─── 持久化层所需的高阶工具函数 ────────────────────────────────────────────────

/**
 * 为所有不需要 hydration 的 session 构建 workspace payload 快照列表，
 * 供持久化层写入主进程文件。
 */
export function buildPersistableSessionWorkspacePayloads(
  sessions: ChatSession[]
): ChatSessionPayloadSnapshot[] {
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
