import type {
  CapabilityAutoApprovalNotice,
  ChatStreamNoticeEvent,
  ContentBlock,
  StreamToolResultEffects,
  SystemToolInstallSuggestion,
  ToolCallBlock,
  WorkspaceAutoApprovalNotice,
  WorkspaceSwitchSuggestion,
} from '@shared/types'
import { serializeToolResultForModel } from '@shared/utils/toolResultSerialization'
import type { ChatSession } from '@/hooks/chat'
import { appendTraceEvent, createTraceEvent } from '../session/chatSessionState'
import { appendAssistantBlock } from './chatStreamMessage.shared'
import { clearConnectionRetryState } from './chatStreamRuntime.shared'

// ─── 重复卡片去重 ─────────────────────────────────────────────────────────────

function hasShownSystemToolSuggestion(
  session: ChatSession,
  suggestion: SystemToolInstallSuggestion
): boolean {
  return session.messages.some((message) =>
    message.blocks.some(
      (block) =>
        block.type === 'system-tool-install-suggestion' && block.suggestion.id === suggestion.id
    )
  )
}

function hasShownCapabilityAutoApprovalNotice(session: ChatSession): boolean {
  return session.messages.some((message) =>
    message.blocks.some((block) => block.type === 'capability-auto-approval')
  )
}

function hasShownWorkspaceSwitchSuggestion(
  session: ChatSession,
  suggestion: WorkspaceSwitchSuggestion
): boolean {
  return session.messages.some((message) =>
    message.blocks.some(
      (block) =>
        block.type === 'workspace-switch-suggestion' && block.suggestion.id === suggestion.id
    )
  )
}

function hasShownWorkspaceAutoApprovalNotice(
  session: ChatSession,
  notice: WorkspaceAutoApprovalNotice
): boolean {
  return session.messages.some((message) =>
    message.blocks.some(
      (block) => block.type === 'workspace-auto-approval' && block.notice.id === notice.id
    )
  )
}

// ─── 工具块辅助 ───────────────────────────────────────────────────────────────

function hasToolCallBlockInCurrentTurn(session: ChatSession, toolCallId: string): boolean {
  const lastUserIndex = session.messages.findLastIndex((message) => message.role === 'user')
  const currentTurnMessages =
    lastUserIndex >= 0 ? session.messages.slice(lastUserIndex + 1) : session.messages

  return currentTurnMessages.some((message) =>
    message.blocks.some((block) => block.type === 'tool-call' && block.toolCallId === toolCallId)
  )
}

function dedupeToolCallBlocks(blocks: ContentBlock[]): ContentBlock[] {
  const deduped: ContentBlock[] = []
  const seenIndexes = new Map<string, number>()

  blocks.forEach((block) => {
    if (block.type !== 'tool-call') {
      deduped.push(block)
      return
    }

    const existingIndex = seenIndexes.get(block.toolCallId)
    if (typeof existingIndex === 'number') {
      deduped[existingIndex] = block
      return
    }

    seenIndexes.set(block.toolCallId, deduped.length)
    deduped.push(block)
  })

  return deduped
}

// ─── 导出函数 ─────────────────────────────────────────────────────────────────

export function applyToolCallToSession(
  session: ChatSession,
  payload: {
    toolCallId: string
    toolName: string
    args: Record<string, unknown>
    categoryId?: import('@shared/types/tool').ToolCategoryId | null
  }
): ChatSession {
  const startedAt = Date.now()
  const toolBlock: ToolCallBlock = {
    type: 'tool-call',
    toolCallId: payload.toolCallId,
    toolName: payload.toolName,
    args: payload.args,
    categoryId: payload.categoryId,
    isRunning: true,
    startedAt,
  }

  if (hasToolCallBlockInCurrentTurn(session, payload.toolCallId)) {
    return session
  }

  const nextSession = clearConnectionRetryState(appendAssistantBlock(session, toolBlock))

  const activeTurn = session.runtime.activeTurn
  const turnPayload = activeTurn === null ? {} : { turn: activeTurn }

  return {
    ...nextSession,
    trace: appendTraceEvent(
      session.trace,
      createTraceEvent('tool-start', {
        ...turnPayload,
        toolCallId: payload.toolCallId,
        toolName: payload.toolName,
        args: payload.args,
      })
    ),
  }
}

export function applyToolResultToSession(
  session: ChatSession,
  payload: {
    toolCallId: string
    result: unknown
    error?: string
    /** 后端计算的副作用语义，前端直接使用，不再解析结果 */
    effects?: StreamToolResultEffects
  }
): ChatSession {
  const finishedAt = Date.now()
  const latestTraceMatch = [...session.trace]
    .reverse()
    .find((event) => event.toolCallId === payload.toolCallId)
  const toolName = latestTraceMatch?.toolName
  const effects = payload.effects ?? {}

  const shouldRefreshWorkspace = !payload.error && !!effects.workspaceRefresh
  const nextTurn = latestTraceMatch?.turn ?? session.runtime.activeTurn
  const turnPayload = nextTurn === null || nextTurn === undefined ? {} : { turn: nextTurn }

  return clearConnectionRetryState({
    ...session,
    updatedAt: Date.now(),
    workspaceVersion: shouldRefreshWorkspace
      ? session.workspaceVersion + 1
      : session.workspaceVersion,
    messages: session.messages.map((message) => ({
      ...message,
      blocks: dedupeToolCallBlocks(
        message.blocks.map((block): ContentBlock => {
          if (block.type === 'tool-call' && block.toolCallId === payload.toolCallId) {
            return {
              ...block,
              result: payload.result,
              serializedResult: serializeToolResultForModel(payload.result),
              error: payload.error,
              isRunning: false,
              finishedAt,
              effects,
            }
          }

          return block
        })
      ),
    })),
    trace: appendTraceEvent(
      session.trace,
      createTraceEvent('tool-finish', {
        ...turnPayload,
        toolCallId: payload.toolCallId,
        toolName,
        result: payload.result,
        error: payload.error,
      })
    ),
  })
}

/**
 * 处理独立 notice 事件（capability-auto-approval / workspace-auto-approval /
 * workspace-switch / system-tool-install），将对应 block 追加到 session。
 * 全部去重逻辑集中于此，各 notice 只渲染一次。
 */
export function applyNoticeToSession(
  session: ChatSession,
  event: ChatStreamNoticeEvent
): ChatSession {
  switch (event.kind) {
    case 'capability-auto-approval': {
      const notice = event.payload as CapabilityAutoApprovalNotice
      if (!notice?.id || hasShownCapabilityAutoApprovalNotice(session)) {
        return session
      }
      return appendAssistantBlock(session, { type: 'capability-auto-approval', notice })
    }

    case 'workspace-auto-approval': {
      const notice = event.payload as WorkspaceAutoApprovalNotice
      if (!notice?.id || hasShownWorkspaceAutoApprovalNotice(session, notice)) {
        return session
      }
      return appendAssistantBlock(session, { type: 'workspace-auto-approval', notice })
    }

    case 'workspace-switch': {
      const suggestion = event.payload as WorkspaceSwitchSuggestion
      if (!suggestion?.id || hasShownWorkspaceSwitchSuggestion(session, suggestion)) {
        return session
      }
      return appendAssistantBlock(session, { type: 'workspace-switch-suggestion', suggestion })
    }

    case 'system-tool-install': {
      const suggestion = event.payload as SystemToolInstallSuggestion
      if (!suggestion?.id || hasShownSystemToolSuggestion(session, suggestion)) {
        return session
      }
      return appendAssistantBlock(session, {
        type: 'system-tool-install-suggestion',
        suggestion,
      })
    }

    default:
      return session
  }
}
