import type { AppLocale } from '@velaros-ai/agent/protocol'
import { isEmpty, isPresent, toNullable } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import type { ConversationRewindPlan } from '@velaros-ai/ui/conversation'

import { useMemoizedFn } from '@hooks/ahooks'
import { deleteProjectCheckpoints } from '@hooks/chat/runtime/effects/chatExecutionCheckpointEffects'
import { restoreRewoundRunChanges } from '@hooks/chat/runtime/effects/chatRunChangesEffects'
import { persistRewoundChatSessionToDiskNow } from '@hooks/chat/runtime/hooks/useChatPersistence'
import { isChatSessionBusy } from '@hooks/chat/runtime/models/chatRuntimeLifecycle'
import { getChatState, updateChatSession } from '@hooks/chat/runtime/models/chatStore'
import { isChatStreamActive } from '@hooks/chat/runtime/models/chatStreamingStore'
import type { ChatMessage, ChatSession } from '@hooks/chat/runtime/models/chatTypes'
import { readMessage } from '@/i18n'
import {
  buildRewindPlan,
  NoRewindFileOutcome,
  resolveRewindFidelity,
  resolveRewindFileCapability,
  type RewindFileOutcome,
  surveyRewindRemoval,
} from '@/utils/chat/chatHistoryRewind.utils'
import { buildRewindNoticeText } from '@/utils/chat/chatRewindNotice.utils'

import { createSystemNoticeMessage } from '../../../state/session/chatSessionFactories'
import {
  getActiveSession,
  rewindSessionWorkspaceContextBeforeMessage,
} from '../../../state/session/chatSessionState'
import type { WithWorkspaceMutationLock } from '../workspaceMutationLock'

interface UseChatExecutionStopRewindParams {
  locale: AppLocale
  pendingClientRequestRef: { current: any }
  interruptActiveStream: (summary: string, options?: { sessionId?: LooseOptional<string> }) => Promise<void>
  bumpConversationVersion: () => void
  runWorkspaceMutationExclusive: WithWorkspaceMutationLock
}

function resolveTargetSession(sessionId?: LooseOptional<string>): ChatSession {
  const trimmed = toNullable(sessionId?.trim())

  return (
    (trimmed ? getChatState().sessions.find((session) => session.id === trimmed) : null) ??
    getActiveSession(getChatState())
  )
}

export function useChatExecutionStopRewind({
  locale,
  pendingClientRequestRef,
  interruptActiveStream,
  bumpConversationVersion,
  runWorkspaceMutationExclusive,
}: UseChatExecutionStopRewindParams): {
  stopStreaming: (options?: { sessionId?: LooseOptional<string> }) => Promise<void>
  buildRewindPlanForMessage: (
    messageId: string,
    options?: { sessionId?: LooseOptional<string> }
  ) => Nullable<ConversationRewindPlan>
  rewindToMessage: (
    messageId: string,
    options?: { restoreFiles?: boolean; sessionId?: LooseOptional<string> }
  ) => Promise<Nullable<ChatMessage>>
} {
  const stopStreaming = useMemoizedFn((options?: { sessionId?: LooseOptional<string> }): Promise<void> => {
    return interruptActiveStream(readMessage(locale, 'chat.userStoppedRun'), options)
  })

  /**
   * 回溯预览：确认框打开那一刻同步算出「这次会移除什么、文件能不能跟着回」。
   *
   * 与真正执行回溯共用同一对纯函数（survey + capability），所以弹窗上写的和实际发生的不会分家。
   */
  const buildRewindPlanForMessage = useMemoizedFn(
    (
      messageId: string,
      options?: { sessionId?: LooseOptional<string> }
    ): Nullable<ConversationRewindPlan> => {
      const session = resolveTargetSession(options?.sessionId)
      const preview = rewindSessionWorkspaceContextBeforeMessage(session, session.id, messageId)
      if (!preview) return null

      const survey = surveyRewindRemoval(preview.removedMessages, preview.removedRoundCheckpoints)

      return buildRewindPlan({
        survey,
        files: resolveRewindFileCapability({
          space: session.space,
          checkpoint: preview.workspaceCheckpoint,
          changedFilePaths: survey.changedFilePaths,
          toolCallCount: survey.toolCallCount,
        }),
      })
    }
  )

  const rewindToMessage = useMemoizedFn(
    async (
      messageId: string,
      options?: { restoreFiles?: boolean; sessionId?: LooseOptional<string> }
    ): Promise<Nullable<ChatMessage>> => {
      const currentSession = resolveTargetSession(options?.sessionId)
      const hasActiveRun =
        isChatStreamActive(currentSession.id) || isChatSessionBusy(currentSession)

      if (hasActiveRun) {
        throw new AppError('VALIDATION', readMessage(locale, 'chat.rewindWhileActive'))
      }

      const rewindedAt = Date.now()
      const preview = rewindSessionWorkspaceContextBeforeMessage(
        currentSession,
        currentSession.id,
        messageId,
        rewindedAt
      )
      if (!preview) {
        throw new AppError('NOT_FOUND', readMessage(locale, 'chat.rewindMessageNotFound'))
      }

      const rewoundMessage = toNullable(preview.removedMessages[0])
      const survey = surveyRewindRemoval(preview.removedMessages, preview.removedRoundCheckpoints)
      const fileCapability = resolveRewindFileCapability({
        space: currentSession.space,
        checkpoint: preview.workspaceCheckpoint,
        changedFilePaths: survey.changedFilePaths,
        toolCallCount: survey.toolCallCount,
      })

      let fileOutcome: RewindFileOutcome = NoRewindFileOutcome
      if (options?.restoreFiles && fileCapability.kind === 'restorable') {
        // 只撤回被移除各轮里 Agent 的改动（旧检查点照旧整根还原）。持工作区互斥锁：还原要改工作树，
        // 不能与发送路径的检查点捕获、收尾采集或别的工作区变更并发跑。
        fileOutcome = await runWorkspaceMutationExclusive(() =>
          restoreRewoundRunChanges({
            sessionId: currentSession.id,
            removedRounds: preview.removedRoundCheckpoints,
            restoreTarget: preview.workspaceCheckpoint!,
          })
        )
      }

      const fidelity = resolveRewindFidelity({ survey, fileOutcome })
      const noticeText = buildRewindNoticeText({ locale, fidelity, survey, fileOutcome })
      const notice = noticeText
        ? createSystemNoticeMessage({ ...noticeText, timestamp: rewindedAt })
        : null

      pendingClientRequestRef.current = null

      let applied = false
      let rewoundSession: Nullable<ChatSession> = null
      updateChatSession(currentSession.id, (session) => {
        const next = rewindSessionWorkspaceContextBeforeMessage(
          session,
          currentSession.id,
          messageId,
          rewindedAt,
          { notice }
        )
        if (!next) return session

        applied = true
        rewoundSession = {
          ...next.session,
          contextView: null,
          contextViewStore: {
            ...next.session.contextViewStore,
            activeViewId: null,
            views: [],
          },
        }
        return rewoundSession
      })

      // 文件已经动过、对话却没截断，是最坏的一种半途而废：宁可报错让用户看见，也不能静默留一个
      // 「磁盘回到过去、对话停在未来」的反向错位。
      if (!applied) {
        throw new AppError(
          fileOutcome.attempted ? 'CONFLICT' : 'NOT_FOUND',
          readMessage(
            locale,
            fileOutcome.attempted ? 'chat.rewindAppliedFilesOnly' : 'chat.rewindMessageNotFound'
          )
        )
      }

      // 订阅驱动的普通保存对分页会话只 patch 窗口、总长只增不减，被截断的消息会留在磁盘上并在
      // 重启后复活。回退必须显式声明新的权威总长，这是唯一允许缩短时间线的写盘路径。
      if (rewoundSession) persistRewoundChatSessionToDiskNow(rewoundSession)

      if (!isEmpty(preview.evictedCheckpoints)) {
        void deleteProjectCheckpoints(
          currentSession.id,
          preview.evictedCheckpoints.map((entry) => ({
            checkpointId: entry.id,
            snapshot: entry.workspaceSnapshot,
          }))
        )
      }
      bumpConversationVersion()

      return isPresent(rewoundMessage) ? rewoundMessage : null
    }
  )

  return { stopStreaming, buildRewindPlanForMessage, rewindToMessage }
}
