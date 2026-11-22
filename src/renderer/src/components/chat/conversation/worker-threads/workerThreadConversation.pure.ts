import { type ConversationView, type ConversationWorkerThread } from '@velaros-ai/ui/conversation'

import { createRuntimeState } from '@/hooks/chat/state/session/chatSessionFactories'
import type { MessageKey } from '@/i18n/messages/index'
import { projectConversationRuntimeForUi } from '@/runtime/conversation/projectProductConversationForUi'

import {
  createWorkerThreadTranscriptMessages,
  isWorkerThreadActive,
} from './workerThreadPresentation.pure'

/** 子会话只适配数据，布局、执行状态、工具卡和滚动全部交给主聊天面板。 */
export function workerThreadConversation(
  sessionId: string,
  thread: ConversationWorkerThread,
  t: (key: MessageKey, params?: Record<string, string | number>) => string,
  activationOnly = false
): ConversationView {
  const active = isWorkerThreadActive(thread)
  // 续跑详情会带回旧活动；侧栏已经按激活顺序展示旧详情。
  const visibleThread = activationOnly
    ? {
        ...thread,
        messages: thread.messages.filter((message) => message.timestamp >= thread.startedAt),
      }
    : thread
  const messages = createWorkerThreadTranscriptMessages(visibleThread, t)
  const runtime = createRuntimeState()
  runtime.status =
    thread.status === 'awaiting_input'
      ? 'awaiting-input'
      : thread.status === 'awaiting_confirmation'
        ? 'awaiting-confirmation'
        : thread.status === 'failed' || thread.status === 'aborted' || thread.status === 'completed'
          ? thread.status
          : active
            ? 'running'
            : 'idle'
  const currentMessages = messages.filter((message) => message.timestamp >= thread.startedAt)
  const blocks = currentMessages.flatMap((message) => message.blocks)
  const phase = thread.phase
  runtime.teamPhase =
    phase === 'researching' ||
    phase === 'executing' ||
    phase === 'synthesizing' ||
    phase === 'verifying' ||
    phase === 'requesting-model'
      ? phase
      : blocks.some((block) => block.type === 'script-execution' && block.status === 'running')
        ? 'executing'
        : 'researching'
  runtime.lastRunStartedAt = thread.startedAt
  runtime.lastRunFinishedAt = active ? null : thread.updatedAt
  runtime.lastError = thread.error
  const view = projectConversationRuntimeForUi(runtime)
  const assistant = currentMessages.at(-1)
  return {
    sessionId: `${sessionId}:${thread.threadId}`,
    activeMemberSessionId: `${sessionId}:${thread.threadId}`,
    supportsProjectFiles: false,
    messages,
    messageRunMarkers:
      assistant?.role === 'assistant' &&
      (thread.status === 'completed' || thread.status === 'failed' || thread.status === 'aborted')
        ? [
            {
              messageId: assistant.id,
              status: thread.status,
              detail: thread.error,
              turnCount: null,
              turnKind: null,
              startedAt: thread.startedAt,
              durationMs: Math.max(0, thread.updatedAt - thread.startedAt),
              timestamp: thread.updatedAt,
            },
          ]
        : [],
    runtime: view,
    isStreaming: active && runtime.status === 'running',
    streamingAssistantMessageId:
      active && assistant?.role === 'assistant' ? assistant.id : undefined,
    hasStreamingThinkingBlock:
      active &&
      runtime.teamPhase === 'researching' &&
      assistant?.blocks.at(-1)?.type === 'thinking',
    runningLabel: t('chat.workerThreadRunning'),
  }
}
