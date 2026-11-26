import type { StreamErrorPayload } from '@velaros/ipc/protocol'

import { optionalWhen } from '@velaros-ai/velaros/core'

import { type ChatSession } from '@/hooks/chat/runtime/hooks/useChat/index'

import {
  appendAssistantFeedbackMessage,
  buildAssistantFailureMessage,
} from '../session/chatSessionMessageState'

import {
  appendSessionTrace,
  type ChatStreamSessionUpdateResult,
  createStoppedSession,
  getRunMarkerTurnMeta,
  setLastAssistantMessageRunMarker,
} from './chatStreamRuntime.shared'

/**
 * 流中断或出错时，把旧会话里仍标记为进行中的工具块收尾，避免 UI 长期显示「执行中」。
 * 不覆盖已有 `error`；无说明时不写 `error`，以免把「被中断」误标为失败。
 */
export function markRunningToolCallsFinishedOnInterrupt(
  session: ChatSession,
  interruptDetail: string
): ChatSession {
  const finishedAt = Date.now()
  const detail = interruptDetail.trim()

  return {
    ...session,
    messages: session.messages.map((message) => ({
      ...message,
      blocks: message.blocks.map((block) =>
        block.type === 'tool-call' && block.isRunning
          ? {
              ...block,
              isRunning: false,
              finishedAt,
              error: optionalWhen(!block.error && !!detail, detail),
            }
          : block
      ),
    })),
  }
}

export function applyErrorState(
  session: ChatSession,
  payload: StreamErrorPayload
): ChatStreamSessionUpdateResult {
  const message = payload.message
  const turnMeta = getRunMarkerTurnMeta(session, 'failed')
  const nextSession = createStoppedSession(session, {
    status: 'failed',
    teamPhase: null,
    activeTurn: null,
    lastError: payload.message ?? session.runtime.lastError,
    lastRunFinishedAt: Date.now(),
  })

  const traceSession = appendSessionTrace(
    setLastAssistantMessageRunMarker(
      {
        ...nextSession,
        messages: messagesWithFailureFeedback(session.messages, message),
      },
      'failed',
      message,
      turnMeta
    ),
    'error',
    {
      summary: message,
      error: payload.message,
    }
  )

  return {
    shouldStopStreaming: true,
    session: markRunningToolCallsFinishedOnInterrupt(
      traceSession,
      message ?? session.runtime.lastError ?? ''
    ),
  }
}

export function applyStreamErrorToSession(session: ChatSession, message: string): ChatSession {
  const turnMeta = getRunMarkerTurnMeta(session, 'failed')
  const nextSession = createStoppedSession(session, {
    status: 'failed',
    teamPhase: null,
    activeTurn: null,
    lastError: message,
    lastRunFinishedAt: Date.now(),
  })

  const traceSession = appendSessionTrace(
    setLastAssistantMessageRunMarker(
      {
        ...nextSession,
        messages: messagesWithFailureFeedback(session.messages, message),
      },
      'failed',
      message,
      turnMeta
    ),
    'error',
    {
      summary: message,
      error: message,
    }
  )

  return markRunningToolCallsFinishedOnInterrupt(traceSession, message)
}

/** 专用媒体已在原位显示生成失败，同一轮无需另加错误气泡。 */
function messagesWithFailureFeedback(
  messages: ChatSession['messages'],
  message: string
): ChatSession['messages'] {
  const latest = messages.at(-1)
  if (
    latest?.role === 'assistant' &&
    latest.blocks.some(
      (block) =>
        block.type === 'media-generation' &&
        (block.status === 'failed' || block.status === 'generating')
    )
  ) {
    const blocks = latest.blocks.map((block) =>
      block.type === 'media-generation' && block.status === 'generating'
        ? { ...block, status: 'failed' as const }
        : block
    )
    return [...messages.slice(0, -1), { ...latest, blocks }]
  }
  return appendAssistantFeedbackMessage(messages, buildAssistantFailureMessage(message), 'error')
}
