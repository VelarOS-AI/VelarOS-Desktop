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
  compactToolResultForDisplay,
  deserializeSerializedToolResult,
  serializeToolResultForModel,
} from '@shared/utils/toolResultSerialization'
import type { ChatSession, ChatTraceEvent } from '../../runtime/chatTypes'

type SessionStorageShape = Omit<ChatSession, 'turnContexts' | 'executionGraph'> | ChatSession

function getMessageText(message: ChatMessage): string {
  return message.blocks
    .filter((block): block is TextBlock => block.type === 'text')
    .map((block) => block.text.trim())
    .filter((text) => !text.isBlank)
    .join('\n')
    .trim()
}

function shouldStoreSerializedInWorkspace(message: ChatMessage): boolean {
  if (message.role !== 'user') {
    return false
  }

  if (message.serializedStoredInWorkspace) {
    return true
  }

  if (!message.serialized) {
    return false
  }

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
  if (block.isRunning) {
    return block
  }

  if (
    block.result === undefined
    && block.serializedResult === undefined
    && !block.resultStoredInWorkspace
  ) {
    return block
  }

  return {
    ...block,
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

function buildStoredToolResult(
  result: unknown,
  serializedResult?: string,
): ChatSessionWorkspaceToolResultPayload {
  return {
    serializedResult: serializedResult ?? serializeToolResultForModel(result),
    displayResult: compactToolResultForDisplay(result),
  }
}

function collectToolResults(session: ChatSession): Record<string, ChatSessionWorkspaceToolResultPayload> {
  const toolResults: Record<string, ChatSessionWorkspaceToolResultPayload> = {}

  session.messages.forEach((message) => {
    message.blocks.forEach((block) => {
      if (
        block.type !== 'tool-call'
        || (block.result === undefined && block.serializedResult === undefined)
      ) {
        return
      }

      if (block.result === undefined) {
        toolResults[block.toolCallId] = {
          serializedResult: block.serializedResult!,
          displayResult: deserializeSerializedToolResult(block.serializedResult!),
        }
        return
      }

      toolResults[block.toolCallId] = buildStoredToolResult(block.result, block.serializedResult)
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
      shouldStoreSerializedInWorkspace(message) && message.serialized
        ? [[message.id, message.serialized] as const]
        : []
    )
  )
}

export function sessionNeedsWorkspacePayloadHydration(session: ChatSession): boolean {
  return (
    session.messages.some(
      (message) =>
        (message.serializedStoredInWorkspace && !message.serialized)
        || message.blocks.some(
          (block) =>
            block.type === 'tool-call' && block.resultStoredInWorkspace && block.result === undefined
        )
    )
    || session.trace.some(
      (event) => event.kind === 'tool-finish' && event.resultStoredInWorkspace && event.result === undefined
    )
  )
}

export function buildSessionWorkspacePayloadFingerprint(session: ChatSession): string {
  const userMessageIds = session.messages
    .flatMap((message) =>
      shouldStoreSerializedInWorkspace(message) && message.serialized ? [message.id] : []
    )
    .join(',')
  const toolResultIds = Object.keys(collectToolResults(session)).sort().join(',')

  return `${session.id}|users:${userMessageIds}|tools:${toolResultIds}`
}

export function buildSessionWorkspacePayloadSnapshot(
  session: ChatSession
): ChatSessionWorkspacePayloadSnapshot {
  return {
    sessionId: session.id,
    userMessages: collectUserMessages(session),
    toolResults: collectToolResults(session),
  }
}

export function stripSessionForStorage(session: SessionStorageShape): SessionStorageShape {
  const messages = session.messages.map((message) => {
    const blocks = message.blocks.map((block): ContentBlock =>
      block.type === 'tool-call' ? stripToolResultBlock(block) : block
    )

    if (shouldStoreSerializedInWorkspace(message)) {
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
      serializedStoredInWorkspace: undefined,
    }
  })

  return {
    ...session,
    messages,
    trace: session.trace.map((event) => stripToolResultEvent(event)),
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
      const serialized = snapshot.userMessages[message.id]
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
