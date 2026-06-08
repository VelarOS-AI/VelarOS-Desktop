import { getRunProfileSelectionDefaults } from '@velaros/core/constants/runProfiles'
import type { AppLocale, ChatMessage, ChatProviderId, ChatSendContextView } from '@velaros/core/types'
import { useMemoizedFn } from '@hooks/ahooks'
import {
  captureWorkspaceCheckpoint,
  deleteWorkspaceCheckpoints,
} from '@hooks/chat/runtime/effects/chatExecutionCheckpointEffects'
import {
  provideChatExecutionGuidance,
  provideChatExecutionInput,
  sendChatExecutionRequest,
} from '@hooks/chat/runtime/ipc/chatExecutionIpcEffects'
import { triggerInitSessionBranch } from '@hooks/chat/runtime/ipc/chatSessionIpcEffects'
import {
  ACTIVE_CHAT_RUN_STATUSES,
  clearInactiveStreamingFlag,
  hasStaleUserAbortForFreshSend,
  hasStaleStreamClaim,
  isAwaitingInputRunStatus,
  repairOrphanStreamingClaim,
} from '@hooks/chat/runtime/models/chatRuntimeLifecycle'
import { chatStreamingStore, getChatStreamConsumer, isChatStreamActive, wasChatStreamUserAborted } from '@hooks/chat/runtime/models/chatStreamingStore'
import type {
  ChatComposerSubmission,
  ChatSession,
  ChatState,
  ConversationCheckpoint,
  QueuedChatSubmission,
} from '@hooks/chat/runtime/models/chatTypes'
import { prepareWorkspaceForOutboundMessage } from '@hooks/workspace/sessionWorkspace/chatSessionWorkspaceBridge'
import { loadPersistedSessionWorkspace } from '@hooks/workspace/sessionWorkspacePersistence'

import {
  applyAwaitingInputSubmitToSession,
  applyGuidanceAcceptedToSession,
  applySendStartToSession,
} from '../../../state/session/chatExecutionActions'
import {
  genId,
  genRunId,
  getActiveSession,
  makeTextBlock,
  serializeMessages,
} from '../../../state/session/chatSessionState'
import { forkSessionTimelineOnSend } from '../../../state/session/chatSessionTimeTravel.pure'
import {
  appendCheckpoint,
  buildCheckpointLabel,
} from '../../../state/session/conversationCheckpoints.pure'
import { buildBranchName, divergeIntoNewBranch } from '../../../state/session/sessionBranches.pure'

function createUserMessage(
  submission: ChatComposerSubmission,
  normalizedText: string,
  guidanceStatus?: ChatMessage['guidanceStatus'],
  scope: Pick<ChatMessage, 'runId' | 'turnId'> = {}
): ChatMessage {
  return {
    id: genId(),
    role: 'user',
    runId: scope.runId,
    turnId: scope.turnId,
    blocks: normalizedText.isBlank ? [] : [makeTextBlock(normalizedText)],
    attachments: optionalWhen(!submission.attachments.isEmpty, submission.attachments),
    browserElementSelections: optionalWhenLazy(
      submission.browserElementSelections && !submission.browserElementSelections.isEmpty,
      () => [...submission.browserElementSelections!]
    ),
    serialized: submission.serialized,
    guidanceStatus,
    timestamp: Date.now(),
  }
}

function createRunScope(runId = genRunId()): Pick<ChatMessage, 'runId' | 'turnId'> {
  return {
    runId,
    turnId: runId,
  }
}

function resolveLatestRunScope(session: ChatSession): Pick<ChatMessage, 'runId' | 'turnId'> {
  const latest = [...session.messages]
    .reverse()
    .find((message) => isNonBlankString(message.runId) && isNonBlankString(message.turnId))

  return {
    runId: latest?.runId,
    turnId: latest?.turnId,
  }
}

function buildModelContextViewPayload(
  session: ChatSession,
  nextMessages: ChatMessage[]
): Nullable<ChatSendContextView> {
  const view = session.contextView
  if (!view || view.coveredMessageCount > nextMessages.length) return null

  if (view.coveredMessageCount === 0) return !isPresent(view.sourceLastMessageId)
      ? {
          viewId: view.id,
          messages: view.messages,
          coveredMessageCount: view.coveredMessageCount,
          sourceLastMessageId: null,
          sourceLastMessageTimestamp: null,
        }
      : null

  const coveredMessage = nextMessages[view.coveredMessageCount - 1]
  if (!coveredMessage || coveredMessage.id !== view.sourceLastMessageId) return null
  if (!isNumber(view.sourceLastMessageTimestamp)) return null
  if (coveredMessage.timestamp !== view.sourceLastMessageTimestamp) return null

  return {
    viewId: view.id,
    messages: view.messages,
    coveredMessageCount: view.coveredMessageCount,
    sourceLastMessageId: view.sourceLastMessageId,
    sourceLastMessageTimestamp: view.sourceLastMessageTimestamp,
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
  handleExecutionFailureForSession: (sessionId: string, error: any) => void
  /** 排队式工作区锁：发送前快照捕获需等待在跑的 travel / branch 完成，避免并发改工作树。 */
  runWorkspaceMutationQueued: <T>(action: () => Promise<T>) => Promise<T>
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
  runWorkspaceMutationQueued,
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
      !isChatStreamActive(sessionId) &&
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

    if (
      hasStaleUserAbortForFreshSend(
        sessionForStreamingChecks,
        wasChatStreamUserAborted(sessionId)
      )
    ) {
      getChatStreamConsumer(sessionId).resetToIdle()
    }

    const hasActiveStream = streamingRef.current && !streamClaimIsStale
    if (hasActiveStream && !isAwaitingInputRunStatus(sessionForStreamingChecks.runtime.status)) {
      if (!shouldAppendUserMessage) return

      if (submission.isGuidance) {
        const message = createUserMessage(
          submission,
          normalizedText,
          'sent',
          resolveLatestRunScope(sessionForStreamingChecks)
        )
        const [serializedGuidance] = serializeMessages([message])
        if (!serializedGuidance) return

        await provideChatExecutionGuidance({
          sessionId,
          message: serializedGuidance,
        })
        updateSession(sessionId, (session) => applyGuidanceAcceptedToSession(session, message))
        return
      }

      const message = createUserMessage(
        submission,
        normalizedText,
        optionalWhenLazy(submission.isGuidance, () => 'pending'),
        createRunScope()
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
      if (normalizedText.isBlank) return

      const userMessage: ChatMessage = {
        id: genId(),
        role: 'user',
        ...resolveLatestRunScope(sessionForStreamingChecks),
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

    if (!shouldAppendUserMessage) return

    const userMessage = createUserMessage(
      submission,
      normalizedText,
      optionalWhenLazy(submission.isGuidance, () => 'sent'),
      createRunScope()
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

    // 会话级时间旅行：本回合开始前（编辑发生前）全自动捕获工作区 + 对话边界检查点（自动命名）。
    const checkpointId = genId()
    const checkpointLabel = buildCheckpointLabel(
      submission.summary || normalizedText,
      userMessage.timestamp
    )
    const checkpointBoundaryCount = currentSession.messages.length
    // 排队式锁：若此刻仍有 travel / branch 的 git 操作在跑，等其完成再捕获，避免并发改工作树。
    // 检查点阶段不标记 streaming/running，避免 Stop 在 IPC 真正发出前可点并写入 user_abort。
    let checkpointCapture: Awaited<ReturnType<typeof captureWorkspaceCheckpoint>>
    try {
      checkpointCapture = await runWorkspaceMutationQueued(() =>
        captureWorkspaceCheckpoint({
          sessionId,
          checkpointId,
          label: checkpointLabel,
        })
      )
    } catch (error) {
      handleExecutionFailureForSession(sessionId, error)
      return
    }

    if (wasChatStreamUserAborted(sessionId)) {
      void deleteWorkspaceCheckpoints(sessionId, [
        { checkpointId, snapshot: checkpointCapture.snapshot },
      ])
      return
    }

    prepareSessionStreamStart(sessionId)
    updateSession(sessionId, (session) =>
      applySendStartToSession(session, nextMessages, submission.summary)
    )
    markSessionStreaming(sessionId, true)
    setPendingClientRequest(sessionId, requestPayload)

    updateSession(sessionId, (session) => {
      // 文件快照是否可用（≥1 个 git 根）决定分支策略：可用时把被放弃的未来「非破坏」归档成新分支
      // （保留其多根工作区快照）；纯非 git 根会话分支整套关闭，退回破坏式 fork（丢弃旧未来并清理其
      // 快照），避免产生看不见、无法切入的分支。两条路径在「未时间旅行」时都为 no-op。
      const branchingSupported = isPresent(session.workspaceSourceRoot)
      let base = session
      let futureEvicted: ConversationCheckpoint[] = []
      if (branchingSupported) {
        base = divergeIntoNewBranch(session, {
          id: genId(),
          name: buildBranchName(checkpointLabel, userMessage.timestamp),
        })
      } else {
        const fork = forkSessionTimelineOnSend(session)
        base = { ...session, checkpoints: fork.checkpoints, headSnapshot: fork.headSnapshot }
        futureEvicted = fork.evicted
      }
      const { timeline, evicted } = appendCheckpoint(base.checkpoints, {
        id: checkpointId,
        label: checkpointLabel,
        createdAt: userMessage.timestamp,
        messageCount: checkpointBoundaryCount,
        cutoffTimestamp: userMessage.timestamp,
        workspaceSnapshot: checkpointCapture.snapshot,
        workspaceSupported: checkpointCapture.supported,
      })
      const evictedAll = [...futureEvicted, ...evicted]
      if (!evictedAll.isEmpty) {
        void deleteWorkspaceCheckpoints(
          sessionId,
          evictedAll.map((entry) => ({ checkpointId: entry.id, snapshot: entry.workspaceSnapshot }))
        )
      }
      // 标志位：首个捕获到 git 根时记录其一，表示此会话支持文件级快照 / 分支隔离（原地多根）。
      const sourceRoot = isPresent(session.workspaceSourceRoot)
        ? session.workspaceSourceRoot
        : toNullable(checkpointCapture.snapshot.roots.first?.root)
      return { ...base, checkpoints: timeline, workspaceSourceRoot: sourceRoot }
    })

    if (currentSession.kind === 'dev') {
      const activeRoot = loadPersistedSessionWorkspace(sessionId).activeRoot
      if (activeRoot) {
        triggerInitSessionBranch(activeRoot, sessionId)
      }
    }

    const pureChatMode = isTrue(submission.pureChatMode ?? currentSession.pureChatMode)
    const requestedRunProfile = submission.runProfile ?? currentSession.runProfile
    const runProfileDefaults = getRunProfileSelectionDefaults(requestedRunProfile)

    void sendChatExecutionRequest({
      sessionId,
      messages: requestPayload,
      modelContextView: buildModelContextViewPayload(currentSession, nextMessages),
      locale,
      provider: toOptionalProvider(currentSession.selectedProvider),
      thinkingDepth: pureChatMode ? 'fast' : runProfileDefaults?.thinkingDepth,
      autoMemoryEnabled: pureChatMode ? false : currentSession.autoMemoryEnabled,
      goalMode: pureChatMode ? false : submission.goalMode ?? currentSession.goalMode,
      pureChatMode,
      webSearchEnabled: pureChatMode ? false : submission.webSearchEnabled ?? currentSession.webSearchEnabled,
      workspaceSandboxEnabled:
        submission.workspaceSandboxEnabled ?? currentSession.workspaceSandboxEnabled,
      permissionApprovalMode: currentSession.permissionApprovalMode,
      model: currentSession.selectedModel || undefined,
      promptFeatures: pureChatMode ? [] : submission.promptFeatures,
      browserControlMode: submission.browserControlMode,
      orchestratorMode: pureChatMode ? 'off' : submission.orchestratorMode,
      selectedSkillIds: pureChatMode ? [] : submission.selectedSkillIds,
      toolSurfaceProfile: runProfileDefaults?.toolSurfaceProfile,
      runProfile: requestedRunProfile,
      agentSurfaceId: toNullable(submission.agentSurfaceId),
      developerContext: toNullable(submission.developerContext),
    }).catch((error) => {
      setPendingClientRequest(sessionId, null)
      handleExecutionFailureForSession(sessionId, error)
    })
  })
}
