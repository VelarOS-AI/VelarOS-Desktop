import type { AppLocale, ChatMessage, ChatProviderId, ChatSendContextView } from '@shared/types'
import { useMemoizedFn } from '@hooks/ahooks'
import {
  provideChatExecutionInput,
  sendChatExecutionRequest,
} from '@hooks/chat/runtime/ipc/chatExecutionIpcEffects'
import { triggerInitSessionBranch } from '@hooks/chat/runtime/ipc/chatSessionIpcEffects'
import {
  ACTIVE_CHAT_RUN_STATUSES,
  clearInactiveStreamingFlag,
  hasStaleStreamClaim,
  isAwaitingInputRunStatus,
  repairOrphanStreamingClaim,
} from '@hooks/chat/runtime/models/chatRuntimeLifecycle'
import { chatStreamingStore } from '@hooks/chat/runtime/models/chatStreamingStore'
import type {
  ChatComposerSubmission,
  ChatSession,
  ChatState,
  QueuedChatSubmission,
} from '@hooks/chat/runtime/models/chatTypes'
import { prepareWorkspaceForOutboundMessage } from '@hooks/workspace/sessionWorkspace/chatSessionWorkspaceBridge'
import { loadPersistedSessionWorkspace } from '@hooks/workspace/sessionWorkspacePersistence'

import {
  applyAwaitingInputSubmitToSession,
  applySendStartToSession,
} from '../../../state/session/chatExecutionActions'
import {
  genId,
  getActiveSession,
  makeTextBlock,
  serializeMessages,
} from '../../../state/session/chatSessionState'

function createUserMessage(
  submission: ChatComposerSubmission,
  normalizedText: string,
  guidanceStatus?: ChatMessage['guidanceStatus']
): ChatMessage {
  return {
    id: genId(),
    role: 'user',
    blocks: normalizedText.isBlank ? [] : [makeTextBlock(normalizedText)],
    attachments: optionalWhen((!submission.attachments.isEmpty), submission.attachments),
    browserElementSelections:
      optionalWhenLazy((submission.browserElementSelections && !submission.browserElementSelections.isEmpty), () => [...submission.browserElementSelections!]),
    serialized: submission.serialized,
    guidanceStatus,
    timestamp: Date.now(),
  }
}

function buildModelContextViewPayload(
  session: ChatSession,
  nextMessages: ChatMessage[]
): Nullable<ChatSendContextView> {
  const view = session.contextView
  if (!view || view.coveredMessageCount > nextMessages.length) {
    return null
  }

  if (view.coveredMessageCount === 0) {
    return !isPresent(view.sourceLastMessageId)
      ? {
          viewId: view.id,
          messages: view.messages,
          coveredMessageCount: view.coveredMessageCount,
        }
      : null
  }

  const coveredMessage = nextMessages[view.coveredMessageCount - 1]
  if (!coveredMessage || coveredMessage.id !== view.sourceLastMessageId) {
    return null
  }

  return {
    viewId: view.id,
    messages: view.messages,
    coveredMessageCount: view.coveredMessageCount,
  }
}

function toOptionalProvider(provider: Nullable<ChatProviderId>): ChatProviderId | undefined {
  return optionalWhenLazy(isPresent(provider), () => provider as ChatProviderId)
}

interface UseChatExecutionSendMessageParams {
  locale: AppLocale
  stateRef: { current: ChatState }
  streamingRef: { current: boolean }
  prepareSessionStreamStart: (sessionId: string) => void
  discardSessionStreamState: (sessionId: string) => void
  enqueueDeferredSubmission: (queued: QueuedChatSubmission) => void
  ensureSessionWorkspacePayloadsHydrated: (sessionId: string) => Promise<void>
  updateSession: (sessionId: string, updater: (session: ChatSession) => ChatSession) => void
  markSessionStreaming: (sessionId: string, streaming: boolean) => void
  setPendingClientRequest: (
    sessionId: string,
    request: Nullable<ReturnType<typeof serializeMessages>>
  ) => void
  handleExecutionFailureForSession: (sessionId: string, error: unknown) => void
}

export function useChatExecutionSendMessage({
  locale,
  stateRef,
  streamingRef,
  prepareSessionStreamStart,
  discardSessionStreamState,
  enqueueDeferredSubmission,
  ensureSessionWorkspacePayloadsHydrated,
  updateSession,
  markSessionStreaming,
  setPendingClientRequest,
  handleExecutionFailureForSession,
}: UseChatExecutionSendMessageParams): (submission: ChatComposerSubmission) => Promise<void> {
  return useMemoizedFn(async (submission: ChatComposerSubmission): Promise<void> => {
    const currentSession = getActiveSession(stateRef.current)
    const sessionId = currentSession.id
    const normalizedText = submission.displayText.trim()
    const hasAttachments =
      !submission.attachments.isEmpty ||
      (!!submission.serialized.imageAttachments && !submission.serialized.imageAttachments.isEmpty)
    const hasSerializedText = !submission.serialized.textBlocks.isEmpty
    const shouldAppendUserMessage = !normalizedText.isBlank || hasAttachments || hasSerializedText

    const orphanStreamClaim =
      currentSession.isStreaming &&
      ACTIVE_CHAT_RUN_STATUSES.has(currentSession.runtime.status) &&
      !chatStreamingStore.activeStreamingSessionIds.has(sessionId) &&
      !chatStreamingStore.streamSessions.has(sessionId)

    const sessionForStreamingChecks = orphanStreamClaim
      ? repairOrphanStreamingClaim(currentSession)
      : currentSession

    if (orphanStreamClaim) {
      discardSessionStreamState(sessionId)
      updateSession(sessionId, repairOrphanStreamingClaim)
    }

    const streamClaimIsStale =
      streamingRef.current && hasStaleStreamClaim(sessionForStreamingChecks)

    if (streamClaimIsStale) {
      discardSessionStreamState(sessionId)
      updateSession(sessionId, clearInactiveStreamingFlag)
    }

    const hasActiveStream = streamingRef.current && !streamClaimIsStale
    if (hasActiveStream && !isAwaitingInputRunStatus(sessionForStreamingChecks.runtime.status)) {
      if (!shouldAppendUserMessage) {
        return
      }

      const message = createUserMessage(
        submission,
        normalizedText,
        optionalWhenLazy(submission.isGuidance, () => 'pending')
      )
      enqueueDeferredSubmission({
        id: message.id,
        sessionId,
        message,
        submission,
      })
      return
    }

    if (isAwaitingInputRunStatus(sessionForStreamingChecks.runtime.status)) {
      if (normalizedText.isBlank) {
        return
      }

      const userMessage: ChatMessage = {
        id: genId(),
        role: 'user',
        blocks: [makeTextBlock(normalizedText)],
        timestamp: Date.now(),
      }

      updateSession(sessionId, (session) => applyAwaitingInputSubmitToSession(session, userMessage))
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

    if (!shouldAppendUserMessage) {
      return
    }

    const userMessage = createUserMessage(
      submission,
      normalizedText,
      optionalWhenLazy(submission.isGuidance, () => 'sent')
    )

    try {
      await prepareWorkspaceForOutboundMessage(sessionId, {
        ensureWorkspacePayloadsHydrated: ensureSessionWorkspacePayloadsHydrated,
      })
    } catch (error) {
      handleExecutionFailureForSession(sessionId, error)
      return
    }

    const nextMessages = [...currentSession.messages, userMessage]
    const requestPayload = serializeMessages(nextMessages)

    prepareSessionStreamStart(sessionId)
    updateSession(sessionId, (session) =>
      applySendStartToSession(session, nextMessages, submission.summary)
    )
    markSessionStreaming(sessionId, true)
    setPendingClientRequest(sessionId, requestPayload)

    if (currentSession.kind === 'dev') {
      const activeRoot = loadPersistedSessionWorkspace(sessionId).activeRoot
      if (activeRoot) {
        triggerInitSessionBranch(activeRoot, sessionId)
      }
    }

    void sendChatExecutionRequest({
      sessionId,
      messages: requestPayload,
      modelContextView: buildModelContextViewPayload(currentSession, nextMessages),
      locale,
      agentExperienceMode: currentSession.agentExperienceMode,
      provider: toOptionalProvider(currentSession.selectedProvider),
      thinkingDepth: currentSession.thinkingDepth,
      permissionApprovalMode: currentSession.permissionApprovalMode,
      model: currentSession.selectedModel || undefined,
      maxSteps: submission.maxSteps,
      promptFeatures: submission.promptFeatures,
      browserControlMode: submission.browserControlMode,
      orchestratorMode: submission.orchestratorMode,
      selectedSkillIds: submission.selectedSkillIds,
      toolSurfaceProfile: submission.toolSurfaceProfile,
      runProfile: submission.runProfile,
      agentSurfaceId: toNullable(submission.agentSurfaceId),
      developerContext: toNullable(submission.developerContext),
    }).catch((error) => {
      setPendingClientRequest(sessionId, null)
      handleExecutionFailureForSession(sessionId, error)
    })
  })
}
