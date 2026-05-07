import { useCallback } from 'react'
import type { ChatMessage } from '@shared/types'
import { AppError } from '@shared/error'
import { Result } from '@shared/result'
import type { AppLocale } from '@shared/types'
import type {
  ChatComposerSubmission,
  ChatSession,
  ChatState,
  QueuedChatSubmission,
} from './chatTypes'
import { readMessage } from '@/i18n/core/i18n.shared'
import { extractMessageFileChangeDescriptors } from '@/utils/messageFileChangeSummary.utils'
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
} from '../state/session/chatSessionState'
import {
  applyAwaitingInputSubmitToSession,
  applyConfirmationResolveToSession,
  applyExecutionFailureToSession,
  applySendStartToSession,
} from '../state/session/chatExecutionActions'
import {
  clearInactiveStreamingFlag,
  hasStaleStreamClaim,
  isAwaitingInputRunStatus,
} from './chatRuntimeLifecycle'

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
}

interface UseChatExecutionActionsReturn {
  sendMessage: (submission: ChatComposerSubmission) => Promise<void>
  resolveConfirmation: (approved: boolean, rejectionMessage?: string | null) => Promise<void>
  stopStreaming: () => void
  clearMessages: () => Promise<void>
  rewindToMessage: (messageId: string) => Promise<ChatMessage | null>
}

function extractRollbackChangeIds(messages: ChatMessage[]): string[] {
  const seen = new Set<string>()
  const changeIds: string[] = []

  for (const message of [...messages].reverse()) {
    for (const descriptor of [...extractMessageFileChangeDescriptors(message)].reverse()) {
      if (seen.has(descriptor.changeId)) {
        continue
      }

      seen.add(descriptor.changeId)
      changeIds.push(descriptor.changeId)
    }
  }

  return changeIds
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

  const handleExecutionFailure = useCallback(
    (error: unknown): void => {
      // If streamingRef is already false, the stream error path already handled
      // this error (e.g. applyStreamErrorToSession on the 'error' stream event).
      // Skipping here prevents the duplicate "terminated" message.
      if (!streamingRef.current) {
        return
      }

      const appError = AppError.from(error, 'IPC')
      const message = formatChatErrorMessage(appError, locale)
      const currentSession = getActiveSession(stateRef.current)

      updateCurrentSession((session) => applyExecutionFailureToSession(session, message))
      discardSessionStreamState(currentSession.id)
    },
    [discardSessionStreamState, locale, stateRef, streamingRef, updateCurrentSession]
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
      const normalizedText = submission.displayText.trim()
      const hasAttachments =
        submission.attachments.length > 0 || !!submission.serialized.imageAttachments?.length
      const streamClaimIsStale = streamingRef.current && hasStaleStreamClaim(currentSession)

      if (streamClaimIsStale) {
        discardSessionStreamState(currentSession.id)
        updateCurrentSession(clearInactiveStreamingFlag)
      }

      const hasActiveStream = streamingRef.current && !streamClaimIsStale
      if (hasActiveStream && !isAwaitingInputRunStatus(currentSession.runtime.status)) {
        if (normalizedText.isBlank && !hasAttachments && submission.serialized.textBlocks.isEmpty) {
          return
        }

        const message = createUserMessage(submission, normalizedText)
        enqueueDeferredSubmission({
          id: message.id,
          sessionId: currentSession.id,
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

        updateCurrentSession((session) => applyAwaitingInputSubmitToSession(session, userMessage))
        streamingRef.current = true

        try {
          await window.api.provideExecutionInput({
            sessionId: currentSession.id,
            answer: normalizedText,
          })
        } catch (error) {
          handleExecutionFailure(error)
        }
        return
      }

      if (normalizedText.isBlank && !hasAttachments && submission.serialized.textBlocks.isEmpty) {
        return
      }

      const userMessage = createUserMessage(submission, normalizedText)

      try {
        await ensureSessionWorkspacePayloadsHydrated(currentSession.id)

        if (hasPersistedSessionWorkspace(currentSession.id)) {
          await ensureSessionWorkspaceHydrated(currentSession.id)
        }
      } catch (error) {
        handleExecutionFailure(error)
        return
      }

      const nextMessages = [...currentSession.messages, userMessage]
      const requestPayload = serializeMessages(nextMessages)

      prepareSessionStreamStart(currentSession.id)
      updateCurrentSession((session) =>
        applySendStartToSession(session, nextMessages, submission.summary)
      )
      streamingRef.current = true
      pendingClientRequestRef.current = requestPayload

      try {
        await window.api.sendChat({
          sessionId: currentSession.id,
          messages: requestPayload,
          locale,
          teamStrategy: currentSession.teamStrategy,
          model: currentSession.selectedModel || undefined,
          promptFeatures: submission.promptFeatures,
          selectedSkillIds: submission.selectedSkillIds,
        })
      } catch (error) {
        pendingClientRequestRef.current = null
        handleExecutionFailure(error)
      }
    },
    [
      handleExecutionFailure,
      locale,
      pendingClientRequestRef,
      prepareSessionStreamStart,
      stateRef,
      streamingRef,
      discardSessionStreamState,
      createUserMessage,
      enqueueDeferredSubmission,
      ensureSessionWorkspacePayloadsHydrated,
      updateCurrentSession,
    ]
  )

  const resolveConfirmation = useCallback(
    async (approved: boolean, rejectionMessage?: string | null): Promise<void> => {
      const currentSession = getActiveSession(stateRef.current)

      if (currentSession.runtime.status !== 'awaiting-confirmation') {
        return
      }

      updateCurrentSession((session) => applyConfirmationResolveToSession(session))
      streamingRef.current = true

      try {
        await window.api.resolveExecutionConfirmation({
          sessionId: currentSession.id,
          approved,
          rejectionMessage: rejectionMessage?.trim() || null,
        })
      } catch (error) {
        handleExecutionFailure(error)
      }
    },
    [handleExecutionFailure, stateRef, streamingRef, updateCurrentSession]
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

      const rollbackChangeIds = extractRollbackChangeIds(checkpoint.removedMessages)
      for (const changeId of rollbackChangeIds) {
        Result.unwrap(await window.api.rollbackFileChange(currentSession.id, changeId))
      }

      Result.unwrap(
        await window.api.deleteMemoriesAfterCheckpoint({
          sessionId: currentSession.id,
          cutoffTimestamp: checkpoint.cutoffTimestamp,
        })
      )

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
