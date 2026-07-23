import { isArray,isBlank, isEmpty, isPresent, isString, optionalWhenLazy } from '@velaros/core'
import type {
  AssistantGeneratedFileBlock,
  ChatMessage,
  ChatSessionWidgetArtifactVersion,
  ChatSessionWorkspacePayloadSnapshot,
  ChatSessionWorkspaceToolResultPayload,
  ContentBlock,
  SerializedMessage,
  TextBlock,
  ToolCallBlock,
} from '@velaros/core/types'
import {
  compactToolInputForModel,
  compactToolResultForDisplay,
  serializeToolResultForRecall,
} from '@velaros/core/utils/toolResultSerialization'

import type {
  ChatSession,
  ChatTraceEvent,
  ChatTurnContextSnapshot,
  ChatWorkspaceContext,
} from '../../runtime/models/chatTypes'

import {
  attachWidgetArtifactSnapshot,
  buildWidgetArtifactKey,
  buildWidgetArtifactRef,
  hydrateWidgetArtifactSnapshot,
  stripWidgetArtifactSnapshot,
} from './chatSessionWidgetArtifacts'

type SessionStorageShape =
  | Omit<ChatSession, 'turnContexts' | 'executionGraph' | 'workerThreads'>
  | ChatSession

function sanitizeSerializedMessageToolInputs(message: SerializedMessage): SerializedMessage {
  if (isEmpty(message.toolCalls)) return message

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
    args: block.toolName === 'show_widget' ? block.args : compactToolInputForModel(block.args),
  }
}

function sanitizeTraceEventToolInput(event: ChatTraceEvent): ChatTraceEvent {
  if (event.kind !== 'tool-start' || !event.args) return event

  return {
    ...event,
    args: compactToolInputForModel(event.args),
  }
}

function getMessageText(message: ChatMessage): string {
  return message.blocks
    .filter((block): block is TextBlock => block.type === 'text')
    .map((block) => block.text.trim())
    .filter((text) => !isBlank(text))
    .join('\n')
    .trim()
}

function shouldStoreSerializedInWorkspace(message: ChatMessage): boolean {
  if (message.serializedStoredInWorkspace) return true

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

function stripToolResultBlock(block: ToolCallBlock): ToolCallBlock {
  const sanitizedBlock = {
    ...stripWidgetArtifactSnapshot(sanitizeToolCallBlockInput(block)),
    modelImage: undefined,
  }

  if (block.isRunning) return sanitizedBlock

  if (
    !isPresent(block.result) &&
    !isPresent(block.serializedResult) &&
    !block.resultStoredInWorkspace
  )
    return sanitizedBlock

  return {
    ...sanitizedBlock,
    result: undefined,
    serializedResult: undefined,
    resultStoredInWorkspace: true,
  }
}

function stripGeneratedFileBlock(block: AssistantGeneratedFileBlock): AssistantGeneratedFileBlock {
  if (!block.data && !block.storedInWorkspace) return block

  return {
    ...block,
    data: undefined,
    storedInWorkspace: true,
  }
}

function hydrateToolResultBlock(
  block: ToolCallBlock,
  toolResults: Record<string, ChatSessionWorkspaceToolResultPayload>,
  widgetArtifacts: Record<string, ChatSessionWidgetArtifactVersion> | undefined
): ToolCallBlock {
  const widgetHydratedBlock = hydrateWidgetArtifactSnapshot(block, widgetArtifacts)

  if (!widgetHydratedBlock.resultStoredInWorkspace) return widgetHydratedBlock

  if (isPresent(widgetHydratedBlock.result) || isPresent(widgetHydratedBlock.serializedResult))
    return {
      ...widgetHydratedBlock,
      resultStoredInWorkspace: undefined,
    }

  const storedResult = toolResults[widgetHydratedBlock.toolCallId]
  if (!storedResult)
    return {
      ...widgetHydratedBlock,
      resultStoredInWorkspace: undefined,
    }

  return {
    ...widgetHydratedBlock,
    result: storedResult.displayResult,
    serializedResult: storedResult.serializedResult,
    resultStoredInWorkspace: undefined,
  }
}

function stripToolResultEvent(event: ChatTraceEvent): ChatTraceEvent {
  if (event.kind !== 'tool-finish') return event

  if (!isPresent(event.result) && !event.resultStoredInWorkspace) return event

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

function stripTurnContextForStorage(context: ChatTurnContextSnapshot): ChatTurnContextSnapshot {
  return {
    ...context,
    clientRequest: null,
    assistantResponse: null,
  }
}

function stripMessagesForStorage(messages: ChatMessage[]): ChatMessage[] {
  return messages.map((message) => {
    const blocks = message.blocks.map((block): ContentBlock => {
      if (block.type === 'tool-call') return stripToolResultBlock(block)
      if (block.type === 'assistant-generated-file') return stripGeneratedFileBlock(block)
      return block
    })
    const serialized = optionalWhenLazy(message.serialized, () =>
      sanitizeSerializedMessageToolInputs(message.serialized!)
    )

    if (shouldStoreSerializedInWorkspace({ ...message, serialized }))
      return {
        ...message,
        blocks,
        serialized: undefined,
        serializedStoredInWorkspace: true,
      }

    return {
      ...message,
      blocks,
      serialized,
      serializedStoredInWorkspace: undefined,
    }
  })
}

function stripTraceForStorage(trace: ChatTraceEvent[]): ChatTraceEvent[] {
  return trace.map((event) => stripToolResultEvent(sanitizeTraceEventToolInput(event)))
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
  result: any,
  serializedResult?: string
): ChatSessionWorkspaceToolResultPayload {
  return {
    // 全保真持久化:serializedResult 是 recall_context 唯一数据源,预算收敛在读取/回放侧。
    serializedResult: serializedResult ?? serializeToolResultForRecall(result),
    displayResult: compactToolResultForDisplay(result),
  }
}

function collectToolResults(
  scope: Pick<ChatSession | ChatWorkspaceContext, 'messages' | 'trace'>
): Record<string, ChatSessionWorkspaceToolResultPayload> {
  const toolResults: Record<string, ChatSessionWorkspaceToolResultPayload> = {}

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

function collectGeneratedFiles(
  scope: Pick<ChatSession | ChatWorkspaceContext, 'messages'>
): NonNullable<ChatSessionWorkspacePayloadSnapshot['generatedFiles']> {
  const generatedFiles: NonNullable<ChatSessionWorkspacePayloadSnapshot['generatedFiles']> = {}

  scope.messages.forEach((message) => {
    message.blocks.forEach((block) => {
      if (block.type !== 'assistant-generated-file' || !block.data) return
      generatedFiles[block.id] = {
        id: block.id,
        mediaType: block.mediaType,
        data: block.data,
        size: block.size,
        filename: block.filename,
      }
    })
  })

  return generatedFiles
}

function collectUserMessages(
  scope: Pick<ChatSession | ChatWorkspaceContext, 'messages'>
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
  scope: Pick<ChatSession | ChatWorkspaceContext, 'messages'>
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

function listWorkspacePayloadScopes(
  session: ChatSession
): Array<Pick<ChatSession | ChatWorkspaceContext, 'messages' | 'trace'>> {
  // 成员即工作区：单个成员会话就是唯一的 payload scope。
  return [session]
}

function collectWidgetArtifacts(
  session: ChatSession
): Record<string, ChatSessionWidgetArtifactVersion> {
  const artifacts: Record<string, ChatSessionWidgetArtifactVersion> = {}
  const collectScope = (scope: Pick<ChatSession | ChatWorkspaceContext, 'messages'>): void => {
    scope.messages.forEach((message) => {
      message.blocks.forEach((block) => {
        if (block.type !== 'tool-call') return

        const artifact =
          block.widgetArtifactSnapshot ??
          attachWidgetArtifactSnapshot({
            sessionId: session.id,
            messageId: message.id,
            block,
            createdAt: message.timestamp,
          }).widgetArtifactSnapshot
        if (!artifact) return

        artifacts[buildWidgetArtifactKey(artifact)] = artifact
      })
    })
  }

  collectScope(session)
  return artifacts
}

function collectWidgetArtifactKeys(session: ChatSession): string[] {
  const keys = new Set<string>()
  const collectScope = (scope: Pick<ChatSession | ChatWorkspaceContext, 'messages'>): void => {
    scope.messages.forEach((message) => {
      message.blocks.forEach((block) => {
        if (block.type !== 'tool-call') return

        if (block.widgetArtifact) {
          keys.add(buildWidgetArtifactKey(block.widgetArtifact))
          return
        }

        if (
          block.toolName === 'show_widget' &&
          !block.error &&
          !block.isRunning &&
          isString(block.args.widget_code) &&
          !isBlank(block.args.widget_code)
        ) {
          keys.add(buildWidgetArtifactKey(buildWidgetArtifactRef(block.toolCallId)))
        }
      })
    })
  }

  collectScope(session)
  return Array.from(keys).toSorted()
}

function mergePayloadMaps<T>(maps: Array<Record<string, T>>): Record<string, T> {
  return Object.assign({}, ...maps)
}

export function sessionNeedsWorkspacePayloadHydration(session: ChatSession): boolean {
  return listWorkspacePayloadScopes(session).some(
    (scope) =>
      scope.messages.some(
        (message) =>
          (message.serializedStoredInWorkspace && !message.serialized) ||
          message.blocks.some((block) => {
            if (block.type === 'assistant-generated-file')
              return !!block.storedInWorkspace && !block.data
            return (
              block.type === 'tool-call' &&
              ((block.resultStoredInWorkspace && !isPresent(block.result)) ||
                (!!block.widgetArtifact && !block.widgetArtifactSnapshot))
            )
          })
      ) ||
      scope.trace.some(
        (event) =>
          event.kind === 'tool-finish' && event.resultStoredInWorkspace && !isPresent(event.result)
      )
  )
}

export function buildSessionWorkspacePayloadFingerprint(session: ChatSession): string {
  const scopes = listWorkspacePayloadScopes(session)
  const serializedMessageIds = scopes
    .flatMap((scope) =>
      scope.messages.flatMap((message) =>
        shouldStoreSerializedInWorkspace(message) && message.serialized ? [message.id] : []
      )
    )
    .join(',')
  const toolResultIds = scopes
    .flatMap((scope) => Object.keys(collectToolResults(scope)))
    .toSorted()
    .join(',')
  const widgetArtifactIds = collectWidgetArtifactKeys(session).join(',')
  const generatedFileIds = scopes
    .flatMap((scope) => Object.values(collectGeneratedFiles(scope)))
    .map((file) => `${file.id}:${file.size}`)
    .toSorted()
    .join(',')

  return `${session.id}|serialized:${serializedMessageIds}|tools:${toolResultIds}|widgets:${widgetArtifactIds}|generated:${generatedFileIds}`
}

export function buildSessionWorkspacePayloadSnapshot(
  session: ChatSession
): ChatSessionWorkspacePayloadSnapshot {
  return {
    sessionId: session.id,
    userMessages: mergePayloadMaps(listWorkspacePayloadScopes(session).map(collectUserMessages)),
    assistantMessages: mergePayloadMaps(
      listWorkspacePayloadScopes(session).map(collectAssistantMessages)
    ),
    toolResults: mergePayloadMaps(listWorkspacePayloadScopes(session).map(collectToolResults)),
    widgetArtifacts: collectWidgetArtifacts(session),
    generatedFiles: mergePayloadMaps(
      listWorkspacePayloadScopes(session).map(collectGeneratedFiles)
    ),
  }
}

export function stripSessionForStorage(session: SessionStorageShape): SessionStorageShape {
  const chatSession = session as Partial<ChatSession>
  const turnContexts = optionalWhenLazy(isArray(chatSession.turnContexts), () =>
    chatSession.turnContexts!.map(stripTurnContextForStorage)
  )

  const {
    workerThreads: _workerThreads,
    executionGraph: _executionGraph,
    ...storedSession
  } = session as ChatSession

  const strippedSession = {
    ...storedSession,
    messages: stripMessagesForStorage(session.messages),
    trace: stripTraceForStorage(session.trace),
  } as SessionStorageShape

  const chatStrippedSession = strippedSession as ChatSession
  if (isArray(turnContexts)) chatStrippedSession.turnContexts = turnContexts

  return strippedSession
}

export function applyWorkspacePayloadSnapshotToSession(
  session: ChatSession,
  snapshot: ChatSessionWorkspacePayloadSnapshot
): ChatSession {
  let didChange = false

  const hydrateScope = <
    TScope extends Pick<ChatSession | ChatWorkspaceContext, 'messages' | 'trace'>,
  >(
    scope: TScope
  ): TScope => {
    const messages = scope.messages.map((message) => {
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
        if (block.type === 'assistant-generated-file') {
          if (!block.storedInWorkspace) return block
          if (block.data) {
            didChange = true
            didChangeBlocks = true
            return { ...block, storedInWorkspace: undefined }
          }

          const storedFile = snapshot.generatedFiles?.[block.id]
          if (!storedFile) return block
          didChange = true
          didChangeBlocks = true
          return {
            ...block,
            mediaType: storedFile.mediaType,
            data: storedFile.data,
            size: storedFile.size,
            filename: storedFile.filename ?? block.filename,
            storedInWorkspace: undefined,
          }
        }

        if (block.type !== 'tool-call') return block

        const hydrated = hydrateToolResultBlock(
          block,
          snapshot.toolResults,
          snapshot.widgetArtifacts
        )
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

    const trace = scope.trace.map((event) => {
      const hydrated = hydrateToolResultEvent(event, snapshot.toolResults)
      if (hydrated !== event) {
        didChange = true
      }
      return hydrated
    })

    return {
      ...scope,
      messages,
      trace,
    }
  }

  const hydratedSessionView = hydrateScope(session)

  return didChange ? { ...hydratedSessionView } : session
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
