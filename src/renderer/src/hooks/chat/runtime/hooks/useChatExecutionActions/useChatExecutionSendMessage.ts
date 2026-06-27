import { WorkspaceSpaceKind } from '@velaros/core/constants/workspaceSpaces'
import type { AppLocale, ChatMessage, ChatProviderId, ChatSendContextView } from '@velaros/core/types'

import { useMemoizedFn } from '@hooks/ahooks'
import {
  captureWorkspaceCheckpoint,
  deleteWorkspaceCheckpoints,
} from '@hooks/chat/runtime/effects/chatExecutionCheckpointEffects'
import type { PrepareSessionStreamStartOptions } from '@hooks/chat/runtime/hooks/useChatStreaming/types'
import {
  provideChatExecutionGuidance,
  provideChatExecutionInput,
  sendChatExecutionRequest,
} from '@hooks/chat/runtime/ipc/chatExecutionIpcEffects'
import { triggerInitSessionBranch } from '@hooks/chat/runtime/ipc/chatSessionIpcEffects'
import {
  ACTIVE_CHAT_RUN_STATUSES,
  clearInactiveStreamingFlag,
  hasStaleStreamClaim,
  hasStaleUserAbortForFreshSend,
  isAwaitingInputRunStatus,
  repairOrphanStreamingClaim,
} from '@hooks/chat/runtime/models/chatRuntimeLifecycle'
import {
  chatStreamingStore,
  getChatStreamConsumer,
  getChatStreamScopeId,
  isChatStreamActive,
  wasChatStreamUserAborted,
} from '@hooks/chat/runtime/models/chatStreamingStore'
import type {
  ChatComposerSubmission,
  ChatSession,
  ChatState,
  ConversationCheckpoint,
  QueuedChatSubmission,
} from '@hooks/chat/runtime/models/chatTypes'
import { prepareWorkspaceForOutboundMessage } from '@hooks/workspace/sessionWorkspace/chatSessionWorkspaceBridge'
import { rendererIpc } from '@/ipc'

import {
  applyAwaitingInputSubmitToSession,
  applyGuidanceAcceptedToSession,
  applyOptimisticUserMessageToSession,
  applySendStartToSession,
} from '../../../state/session/chatExecutionActions'
import {
  genId,
  genRunId,
  getActiveSession,
  makeTextBlock,
  deriveSessionWorkspaceContextView,
  serializeMessages,
  updateSessionWorkspaceContext,
} from '../../../state/session/chatSessionState'
import { forkSessionTimelineOnSend } from '../../../state/session/chatSessionTimeTravel.pure'
import {
  appendCheckpoint,
  buildCheckpointLabel,
} from '../../../state/session/conversationCheckpoints.pure'
import { buildBranchName, divergeIntoNewBranch } from '../../../state/session/sessionBranches.pure'
import { buildSessionLineageContext } from '../useChat/pure'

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
  prepareSessionStreamStart: (
    sessionId: string,
    options?: PrepareSessionStreamStartOptions
  ) => void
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
    const sourceSession = getActiveSession(stateRef.current)
    const sessionId = sourceSession.id
    const activeWorkspaceContextId = sourceSession.activeWorkspaceContextId
    const currentSession = deriveSessionWorkspaceContextView(
      sourceSession,
      activeWorkspaceContextId
    )
    const streamScopeId = getChatStreamScopeId(sessionId, activeWorkspaceContextId)
    const normalizedText = submission.displayText.trim()
    const sessionSpace = currentSession.space ?? WorkspaceSpaceKind.Project
    const isSystemSpace = sessionSpace === WorkspaceSpaceKind.System
    const isProjectSpace = sessionSpace === WorkspaceSpaceKind.Project
    // pureChatMode 与 space 解耦：纯聊天是独立开关（剥离提示特性/技能/agent），
    // 与「在哪个工作区」无关。System 工作区默认仍是完整 Agent。
    const pureChatMode = currentSession.pureChatMode
    const hasAttachments =
      !submission.attachments.isEmpty ||
      (!!submission.serialized.imageAttachments && !submission.serialized.imageAttachments.isEmpty)
    const hasSerializedText = !submission.serialized.textBlocks.isEmpty
    const shouldAppendUserMessage = !normalizedText.isBlank || hasAttachments || hasSerializedText

    const orphanStreamClaim =
      currentSession.isStreaming &&
      ACTIVE_CHAT_RUN_STATUSES.has(currentSession.runtime.status) &&
      !isChatStreamActive(sessionId, activeWorkspaceContextId) &&
      !chatStreamingStore.streamSessions.has(streamScopeId)

    const sessionForStreamingChecks = orphanStreamClaim
      ? repairOrphanStreamingClaim(currentSession)
      : currentSession

    if (orphanStreamClaim) {
      discardSessionStreamState(streamScopeId)
      updateSession(sessionId, (session) =>
        updateSessionWorkspaceContext(
          session,
          activeWorkspaceContextId,
          repairOrphanStreamingClaim
        )
      )
    }

    const activeWorkspaceContextStreamActive = isChatStreamActive(
      sessionId,
      activeWorkspaceContextId
    )
    const streamClaimIsStale =
      activeWorkspaceContextStreamActive && hasStaleStreamClaim(sessionForStreamingChecks)

    if (streamClaimIsStale) {
      discardSessionStreamState(streamScopeId)
      updateSession(sessionId, (session) =>
        updateSessionWorkspaceContext(
          session,
          activeWorkspaceContextId,
          clearInactiveStreamingFlag
        )
      )
    }

    if (
      hasStaleUserAbortForFreshSend(
        sessionForStreamingChecks,
        wasChatStreamUserAborted(sessionId, activeWorkspaceContextId)
      )
    ) {
      getChatStreamConsumer(sessionId, activeWorkspaceContextId).resetToIdle()
    }

    const hasActiveStream = activeWorkspaceContextStreamActive && !streamClaimIsStale
    if (hasActiveStream && !isAwaitingInputRunStatus(sessionForStreamingChecks.runtime.status)) {
      if (!shouldAppendUserMessage) return

      if (activeWorkspaceContextStreamActive && submission.isGuidance) {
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
          workspaceContextId: activeWorkspaceContextId,
          message: serializedGuidance,
        })
        updateSession(sessionId, (session) =>
          updateSessionWorkspaceContext(session, activeWorkspaceContextId, (contextSession) =>
            applyGuidanceAcceptedToSession(contextSession, message)
          )
        )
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
        workspaceContextId: activeWorkspaceContextId,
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

      updateSession(sessionId, (session) =>
        updateSessionWorkspaceContext(session, activeWorkspaceContextId, (contextSession) =>
          applyAwaitingInputSubmitToSession(contextSession, userMessage)
        )
      )
      prepareSessionStreamStart(sessionId, {
        htmlArtifactProtocolEnabled: false,
        workspaceContextId: activeWorkspaceContextId,
      })
      markSessionStreaming(streamScopeId, true)

      try {
        await provideChatExecutionInput({
          sessionId,
          workspaceContextId: activeWorkspaceContextId,
          answer: normalizedText,
        })
      } catch (error) {
        handleExecutionFailureForSession(streamScopeId, error)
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
    const nextMessages = [...currentSession.messages, userMessage]
    const requestPayload = serializeMessages(nextMessages)

    prepareSessionStreamStart(sessionId, {
      htmlArtifactProtocolEnabled: false,
      workspaceContextId: activeWorkspaceContextId,
    })
    markSessionStreaming(streamScopeId, true)
    updateSession(sessionId, (session) =>
      updateSessionWorkspaceContext(session, activeWorkspaceContextId, (contextSession) =>
        applyOptimisticUserMessageToSession(contextSession, userMessage)
      )
    )

    try {
      const activeWorkspaceContext = currentSession.workspaceContexts.find(
        (context) => context.id === activeWorkspaceContextId
      )
      await prepareWorkspaceForOutboundMessage(sessionId, {
        ensureWorkspacePayloadsHydrated: ensureSessionWorkspacePayloadsHydrated,
        activeWorkspaceContextRootPath: currentSession.projectRef,
        activeWorkspaceContextBrowserSiteUrl: activeWorkspaceContext?.browserSiteUrl,
        activeWorkspaceContextSpace: currentSession.space,
        workspaceRootApi: rendererIpc.workspace,
      })
    } catch (error) {
      handleExecutionFailureForSession(streamScopeId, error)
      return
    }

    // 会话级时间旅行：本回合开始前（编辑发生前）全自动捕获工作区 + 对话边界检查点（自动命名）。
    const checkpointId = genId()
    const checkpointLabel = buildCheckpointLabel(
      submission.summary || normalizedText,
      userMessage.timestamp
    )
    const checkpointBoundaryCount = currentSession.messages.length
    // 排队式锁：若此刻仍有 travel / branch 的 git 操作在跑，等其完成再捕获，避免并发改工作树。
    let checkpointCapture: Awaited<ReturnType<typeof captureWorkspaceCheckpoint>>
    try {
      checkpointCapture = await runWorkspaceMutationQueued(() =>
        captureWorkspaceCheckpoint({
          sessionId,
          checkpointId,
          label: checkpointLabel,
          rootPath: currentSession.projectRef,
        })
      )
    } catch (error) {
      handleExecutionFailureForSession(streamScopeId, error)
      return
    }

    if (wasChatStreamUserAborted(sessionId, activeWorkspaceContextId)) {
      void deleteWorkspaceCheckpoints(sessionId, [
        { checkpointId, snapshot: checkpointCapture.snapshot },
      ])
      return
    }

    updateSession(sessionId, (session) =>
      updateSessionWorkspaceContext(session, activeWorkspaceContextId, (contextSession) =>
        applySendStartToSession(contextSession, nextMessages, submission.summary)
      )
    )
    setPendingClientRequest(streamScopeId, requestPayload)

    updateSession(sessionId, (current) =>
      updateSessionWorkspaceContext(current, activeWorkspaceContextId, (session) => {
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
    )

    if (currentSession.kind === 'dev') {
      const activeRoot = currentSession.projectRef?.trim()
      if (activeRoot) {
        triggerInitSessionBranch(activeRoot, sessionId)
      }
    }

    void sendChatExecutionRequest({
      sessionId,
      workspaceContextId: activeWorkspaceContextId,
      workspaceRoot: currentSession.projectRef || undefined,
      messages: requestPayload,
      modelContextView: buildModelContextViewPayload(currentSession, nextMessages),
      sessionLineage: buildSessionLineageContext(currentSession, {
        activeCheckpointId: checkpointId,
        cutoffTimestamp: userMessage.timestamp,
      }),
      locale,
      provider: toOptionalProvider(currentSession.selectedProvider),
      goalMode: isSystemSpace ? false : submission.goalMode ?? currentSession.goalMode,
      space: sessionSpace,
      pureChatMode,
      model: currentSession.selectedModel || undefined,
      runProfile: pureChatMode ? 'auto' : submission.runProfile,
      promptFeatures: pureChatMode ? [] : submission.promptFeatures,
      orchestratorMode: isProjectSpace && !pureChatMode ? submission.orchestratorMode : 'off',
      selectedSkillIds: pureChatMode ? [] : submission.selectedSkillIds,
      agentSurfaceId: toNullable(submission.agentSurfaceId),
      developerContext: toNullable(submission.developerContext),
    }).catch((error) => {
      setPendingClientRequest(streamScopeId, null)
      handleExecutionFailureForSession(streamScopeId, error)
    })
  })
}
