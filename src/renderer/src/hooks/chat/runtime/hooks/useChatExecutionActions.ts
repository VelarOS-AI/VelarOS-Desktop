import { useCallback } from 'react'
import { AppError } from '@shared/error'
import type { AppLocale, ChatMessage, SerializedMessage } from '@shared/types'
import type {
  ChatComposerSubmission,
  ChatSession,
  ChatState,
  QueuedChatSubmission,
} from '@/hooks/chat/runtime/models/chatTypes'
import { readMessage } from '@/i18n/core/i18n.shared'
import {
  ensureSessionWorkspaceHydrated,
  hasPersistedSessionWorkspace,
} from '@/hooks/workspace/sessionWorkspacePersistence'
import {
  createSession,
  formatChatErrorMessage,
  genId,
  getActiveSession,
  makeTextBlock,
  rewindSessionBeforeMessage,
  serializeMessages,
} from '../../state/session/chatSessionState'
import {
  applyAwaitingInputSubmitToSession,
  applyConfirmationResolveToSession,
  applyExecutionFailureToSession,
  applySendStartToSession,
} from '../../state/session/chatExecutionActions'
import {
  clearInactiveStreamingFlag,
  hasStaleStreamClaim,
  isAwaitingInputRunStatus,
} from '@/hooks/chat/runtime/models/chatRuntimeLifecycle'
import {
  deleteMemoriesAfterCheckpoint,
  rollbackRemovedMessageFileChanges,
} from '@/hooks/chat/runtime/effects/chatExecutionRewindEffects'
import {
  provideChatExecutionInput,
  resolveChatExecutionConfirmation,
  sendChatExecutionRequest,
} from '@/hooks/chat/runtime/ipc/chatExecutionIpcEffects'
import { triggerInitSessionBranch } from '@/hooks/chat/runtime/ipc/chatSessionIpcEffects'
import { loadPersistedSessionWorkspace } from '@/hooks/workspace/sessionWorkspacePersistence'

interface UseChatExecutionActionsOptions {
  locale: AppLocale
  stateRef: { current: ChatState }
  streamingRef: { current: boolean }
  pendingClientRequestRef: { current: ReturnType<typeof serializeMessages> | null }
  prepareSessionStreamStart: (sessionId: string) => void
  interruptActiveStream: (summary: string) => void
  discardSessionStreamState: (sessionId: string) => void
  enqueueDeferredSubmission: (queued: QueuedChatSubmission) => void
  ensureSessionWorkspacePayloadsHydrated: (sessionId: string) => Promise<void>
  updateCurrentSession: (updater: (session: ChatSession) => ChatSession) => void
  updateSession: (sessionId: string, updater: (session: ChatSession) => ChatSession) => void
  bumpConversationVersion: () => void
  /** 直接按 sessionId 标记流式状态，绕过活跃 session 代理 */
  markSessionStreaming: (sessionId: string, streaming: boolean) => void
  /** 直接按 sessionId 检查流式状态，绕过活跃 session 代理 */
  isSessionStreaming: (sessionId: string) => boolean
  /** 直接按 sessionId 写入 pendingClientRequest，绕过活跃 session 代理 */
  setPendingClientRequest: (sessionId: string, request: SerializedMessage[] | null) => void
}

interface UseChatExecutionActionsReturn {
  sendMessage: (submission: ChatComposerSubmission) => Promise<void>
  resolveConfirmation: (approved: boolean, rejectionMessage?: string | null) => Promise<void>
  stopStreaming: () => void
  clearMessages: () => Promise<void>
  rewindToMessage: (messageId: string) => Promise<ChatMessage | null>
}

export function useChatExecutionActions({
  locale,
  stateRef,
  streamingRef,
  pendingClientRequestRef,
  prepareSessionStreamStart,
  interruptActiveStream,
  discardSessionStreamState,
  enqueueDeferredSubmission,
  ensureSessionWorkspacePayloadsHydrated,
  updateCurrentSession,
  updateSession,
  bumpConversationVersion,
  markSessionStreaming,
  isSessionStreaming,
  setPendingClientRequest,
}: UseChatExecutionActionsOptions): UseChatExecutionActionsReturn {
  const createUserMessage = useCallback(
    (submission: ChatComposerSubmission, normalizedText: string): ChatMessage => ({
      id: genId(),
      role: 'user',
      blocks: normalizedText.isBlank ? [] : [makeTextBlock(normalizedText)],
      attachments: submission.attachments.length ? submission.attachments : undefined,
      serialized: submission.serialized,
      timestamp: Date.now(),
    }),
    []
  )

  /**
   * 按指定 sessionId 处理执行失败。
   * 不依赖活跃 session 代理（streamingRef / updateCurrentSession），
   * 避免在 sendMessage 的异步回调触发时 activeSessionId 已切换导致错误写入别的 session。
   */
  const handleExecutionFailureForSession = useCallback(
    (sessionId: string, error: unknown): void => {
      // 如果该 session 的流式状态已被 stream error 事件处理过（applyStreamErrorToSession），
      // isSessionStreaming 已为 false，跳过以防重复写入终止消息。
      if (!isSessionStreaming(sessionId)) {
        return
      }

      const appError = AppError.from(error, 'IPC')
      const message = formatChatErrorMessage(appError, locale)

      updateSession(sessionId, (session) => applyExecutionFailureToSession(session, message))
      discardSessionStreamState(sessionId)
    },
    [discardSessionStreamState, isSessionStreaming, locale, updateSession]
  )

  const resetActiveSession = useCallback(
    (bumpVersion: boolean): void => {
      if (streamingRef.current) {
        interruptActiveStream(readMessage(locale, 'chat.userStoppedRun'))
      }

      pendingClientRequestRef.current = null

      updateCurrentSession((session) => {
        const clearedSession = createSession(
          session.id,
          session.createdAt,
          session.teamStrategy,
          session.selectedModel,
          session.kind
        )

        return {
          ...clearedSession,
          updatedAt: Date.now(),
        }
      })

      if (bumpVersion) {
        bumpConversationVersion()
      }
    },
    [
      bumpConversationVersion,
      interruptActiveStream,
      pendingClientRequestRef,
      streamingRef,
      updateCurrentSession,
    ]
  )

  const sendMessage = useCallback(
    async (submission: ChatComposerSubmission): Promise<void> => {
      const currentSession = getActiveSession(stateRef.current)
      // 在函数入口处固定 sessionId，后续所有写操作均使用此 id，
      // 避免 await 期间用户切换 session 后写入错误的 session。
      const sessionId = currentSession.id
      const normalizedText = submission.displayText.trim()
      const hasAttachments =
        submission.attachments.length > 0 || !!submission.serialized.imageAttachments?.length
      const streamClaimIsStale = streamingRef.current && hasStaleStreamClaim(currentSession)

      if (streamClaimIsStale) {
        discardSessionStreamState(sessionId)
        updateSession(sessionId, clearInactiveStreamingFlag)
      }

      const hasActiveStream = streamingRef.current && !streamClaimIsStale
      if (hasActiveStream && !isAwaitingInputRunStatus(currentSession.runtime.status)) {
        if (normalizedText.isBlank && !hasAttachments && submission.serialized.textBlocks.isEmpty) {
          return
        }

        const message = createUserMessage(submission, normalizedText)
        enqueueDeferredSubmission({
          id: message.id,
          sessionId,
          message,
          submission,
        })
        return
      }

      if (isAwaitingInputRunStatus(currentSession.runtime.status)) {
        if (normalizedText.isBlank) {
          return
        }

        const userMessage: ChatMessage = {
          id: genId(),
          role: 'user',
          blocks: [makeTextBlock(normalizedText)],
          timestamp: Date.now(),
        }

        updateSession(sessionId, (session) =>
          applyAwaitingInputSubmitToSession(session, userMessage)
        )
        markSessionStreaming(sessionId, true)

        try {
          await provideChatExecutionInput({
            sessionId,
            answer: normalizedText,
          })
        } catch (error) {
          handleExecutionFailureForSession(sessionId, error)
        }
        return
      }

      if (normalizedText.isBlank && !hasAttachments && submission.serialized.textBlocks.isEmpty) {
        return
      }

      const userMessage = createUserMessage(submission, normalizedText)

      try {
        await ensureSessionWorkspacePayloadsHydrated(sessionId)

        if (hasPersistedSessionWorkspace(sessionId)) {
          await ensureSessionWorkspaceHydrated(sessionId)
        }
      } catch (error) {
        handleExecutionFailureForSession(sessionId, error)
        return
      }

      const nextMessages = [...currentSession.messages, userMessage]
      const requestPayload = serializeMessages(nextMessages)

      prepareSessionStreamStart(sessionId)
      // 使用 updateSession(sessionId) 而非 updateCurrentSession，
      // 确保即使 await 期间 activeSessionId 已切换，消息也写入正确的 session。
      updateSession(sessionId, (session) =>
        applySendStartToSession(session, nextMessages, submission.summary)
      )
      markSessionStreaming(sessionId, true)
      setPendingClientRequest(sessionId, requestPayload)

      // dev session 且 workspaceRoot 存在时，后台异步初始化 session 主线分支，不阻塞消息发送。
      if (currentSession.kind === 'dev') {
        const activeRoot = loadPersistedSessionWorkspace(sessionId).activeRoot
        if (activeRoot) {
          triggerInitSessionBranch(activeRoot, sessionId)
        }
      }

      void sendChatExecutionRequest({
        sessionId,
        messages: requestPayload,
        locale,
        teamStrategy: currentSession.teamStrategy,
        model: currentSession.selectedModel || undefined,
        promptFeatures: submission.promptFeatures,
        selectedSkillIds: submission.selectedSkillIds,
        developerContext: submission.developerContext ?? null,
      }).catch((error) => {
        // 清除该 session 自己的 pending request，不影响其他 session。
        setPendingClientRequest(sessionId, null)
        handleExecutionFailureForSession(sessionId, error)
      })
    },
    [
      handleExecutionFailureForSession,
      locale,
      prepareSessionStreamStart,
      stateRef,
      streamingRef,
      discardSessionStreamState,
      createUserMessage,
      enqueueDeferredSubmission,
      ensureSessionWorkspacePayloadsHydrated,
      updateSession,
      markSessionStreaming,
      setPendingClientRequest,
    ]
  )

  const resolveConfirmation = useCallback(
    async (approved: boolean, rejectionMessage?: string | null): Promise<void> => {
      const currentSession = getActiveSession(stateRef.current)

      if (currentSession.runtime.status !== 'awaiting-confirmation') {
        return
      }

      const sessionId = currentSession.id
      updateSession(sessionId, (session) => applyConfirmationResolveToSession(session))
      markSessionStreaming(sessionId, true)

      try {
        await resolveChatExecutionConfirmation({
          sessionId,
          approved,
          rejectionMessage: rejectionMessage?.trim() || null,
        })
      } catch (error) {
        handleExecutionFailureForSession(sessionId, error)
      }
    },
    [handleExecutionFailureForSession, markSessionStreaming, stateRef, updateSession]
  )

  const stopStreaming = useCallback((): void => {
    interruptActiveStream(readMessage(locale, 'chat.userStoppedRun'))
  }, [interruptActiveStream, locale])

  const clearMessages = useCallback(async (): Promise<void> => {
    if (streamingRef.current) {
      throw new AppError('VALIDATION', readMessage(locale, 'topBar.clearWhileStreaming'))
    }

    resetActiveSession(true)
  }, [locale, resetActiveSession, streamingRef])

  const rewindToMessage = useCallback(
    async (messageId: string): Promise<ChatMessage | null> => {
      const currentSession = getActiveSession(stateRef.current)
      const hasActiveRun =
        streamingRef.current ||
        currentSession.isStreaming ||
        currentSession.runtime.status === 'running' ||
        currentSession.runtime.status === 'awaiting-confirmation' ||
        currentSession.runtime.status === 'awaiting-input'

      if (hasActiveRun) {
        throw new AppError('VALIDATION', readMessage(locale, 'chat.rewindWhileActive'))
      }

      const checkpoint = rewindSessionBeforeMessage(currentSession, messageId)
      if (!checkpoint) {
        throw new AppError('NOT_FOUND', readMessage(locale, 'chat.rewindMessageNotFound'))
      }
      const rewoundMessage = checkpoint.removedMessages[0] ?? null

      await rollbackRemovedMessageFileChanges(currentSession.id, checkpoint.removedMessages)
      await deleteMemoriesAfterCheckpoint(currentSession.id, checkpoint.cutoffTimestamp)

      pendingClientRequestRef.current = null
      updateSession(currentSession.id, (session) => {
        const nextCheckpoint = rewindSessionBeforeMessage(session, messageId)
        return nextCheckpoint?.session ?? session
      })
      bumpConversationVersion()

      return rewoundMessage
    },
    [
      bumpConversationVersion,
      locale,
      pendingClientRequestRef,
      stateRef,
      streamingRef,
      updateSession,
    ]
  )

  return {
    sendMessage,
    resolveConfirmation,
    stopStreaming,
    clearMessages,
    rewindToMessage,
  }
}
