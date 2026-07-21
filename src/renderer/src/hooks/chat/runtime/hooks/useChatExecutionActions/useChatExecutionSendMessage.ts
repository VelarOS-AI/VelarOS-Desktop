import { hasHtmlArtifactPromptFeature } from '@velaros/core/constants/promptFeatures'
import { WorkspaceSpaceKind } from '@velaros/core/constants/workspaceSpaces'
import { AppError } from '@velaros/core/error'
import type {
  AppLocale,
  ChatMessage,
  ChatProviderId,
  ChatSendContextView,
} from '@velaros/core/types'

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
import {
  clearInactiveStreamingFlag,
  hasStaleStreamClaim,
  hasStaleUserAbortForFreshSend,
  isAwaitingInputRunStatus,
  repairOrphanStreamingClaim,
} from '@hooks/chat/runtime/models/chatRuntimeLifecycle'
import { getChatState, updateChatSession } from '@hooks/chat/runtime/models/chatStore'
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
  QueuedChatSubmission,
} from '@hooks/chat/runtime/models/chatTypes'
import { readTurnContextSnapshot } from '@hooks/chat/turncontext/useChatTurnContext'
import { prepareWorkspaceForOutboundMessage } from '@hooks/workspace/sessionWorkspace/chatSessionWorkspaceBridge'
import {
  applyTurnContextFreezeToMessage,
  freezeTurnContextForSend,
} from '@utils/chat/turnContextFreeze'
import { rendererIpc } from '@/ipc'
import { useCloudFeatureAccess } from '@/runtime/account/CloudAccountContext'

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
  serializeMessages,
  updateSessionWorkspaceContext,
} from '../../../state/session/chatSessionState'
import {
  appendCheckpoint,
  buildCheckpointLabel,
} from '../../../state/session/conversationCheckpoints.pure'
import { buildSessionLineageContext } from '../useChat/pure'

const WebRemoteProviderId = 'web-remote' as ChatProviderId

function createUserMessage(
  submission: ChatComposerSubmission,
  normalizedText: string,
  guidanceStatus?: ChatMessage['guidanceStatus'],
  scope: Pick<ChatMessage, 'runId' | 'turnId'> = {},
  id: string = genId()
): ChatMessage {
  return {
    id,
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

  if (view.coveredMessageCount === 0)
    return !isPresent(view.sourceLastMessageId)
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
  prepareSessionStreamStart: (sessionId: string, options?: PrepareSessionStreamStartOptions) => void
  discardSessionStreamState: (sessionId: string) => void
  enqueueDeferredSubmission: (queued: QueuedChatSubmission) => void
  ensureSessionWorkspacePayloadsHydrated: (sessionId: string) => Promise<void>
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
  prepareSessionStreamStart,
  discardSessionStreamState,
  enqueueDeferredSubmission,
  ensureSessionWorkspacePayloadsHydrated,
  markSessionStreaming,
  setPendingClientRequest,
  handleExecutionFailureForSession,
  runWorkspaceMutationQueued,
}: UseChatExecutionSendMessageParams): (
  submission: ChatComposerSubmission,
  options?: { sessionId?: LooseOptional<string> }
) => Promise<void> {
  const featureAccess = useCloudFeatureAccess()
  return useMemoizedFn(
    async (
      submission: ChatComposerSubmission,
      options?: { sessionId?: LooseOptional<string> }
    ): Promise<void> => {
      const targetSessionId = toNullable(options?.sessionId?.trim())
      const sourceSession =
        (targetSessionId
          ? getChatState().sessions.find((session) => session.id === targetSessionId)
          : null) ?? getActiveSession(getChatState())
      const sessionId = sourceSession.id
      const activeMemberSessionId = sourceSession.id
      const currentSession = sourceSession
      const streamScopeId = getChatStreamScopeId(sessionId)
      const normalizedText = submission.displayText.trim()
      const effectiveWorkspaceRoot =
        submission.workspaceRootOverride?.trim() || currentSession.rootPath
      const sessionSpace =
        submission.space ??
        (effectiveWorkspaceRoot
          ? WorkspaceSpaceKind.Project
          : (currentSession.space ?? WorkspaceSpaceKind.Project))
      const isSystemSpace = sessionSpace === WorkspaceSpaceKind.System
      // pureChatMode 与 space 解耦：纯聊天是独立开关（剥离提示特性/技能/agent），
      // 与「在哪个工作区」无关。System 工作区默认仍是完整 Agent。
      const pureChatMode =
        submission.pureChatMode ??
        (submission.workspaceRootOverride ? false : currentSession.pureChatMode)
      const hasAttachments =
        !submission.attachments.isEmpty ||
        (!!submission.serialized.imageAttachments &&
          !submission.serialized.imageAttachments.isEmpty)
      const hasSerializedText = !submission.serialized.textBlocks.isEmpty
      const shouldAppendUserMessage = !normalizedText.isBlank || hasAttachments || hasSerializedText

      // 会话仍声称在跑（未过期的 stream claim）但底层流与缓冲都已不存在 → 孤儿声明，修复后放行发送。
      const orphanStreamClaim =
        !hasStaleStreamClaim(currentSession) &&
        !isChatStreamActive(sessionId) &&
        !chatStreamingStore.streamSessions.has(streamScopeId)

      const sessionForStreamingChecks = orphanStreamClaim
        ? repairOrphanStreamingClaim(currentSession)
        : currentSession

      if (orphanStreamClaim) {
        discardSessionStreamState(streamScopeId)
        updateChatSession(sessionId, (session) =>
          updateSessionWorkspaceContext(session, repairOrphanStreamingClaim)
        )
      }

      const activeWorkspaceContextStreamActive = isChatStreamActive(sessionId)
      const streamClaimIsStale =
        activeWorkspaceContextStreamActive && hasStaleStreamClaim(sessionForStreamingChecks)

      if (streamClaimIsStale) {
        discardSessionStreamState(streamScopeId)
        updateChatSession(sessionId, (session) =>
          updateSessionWorkspaceContext(session, clearInactiveStreamingFlag)
        )
      }

      if (
        hasStaleUserAbortForFreshSend(
          sessionForStreamingChecks,
          wasChatStreamUserAborted(sessionId)
        )
      ) {
        getChatStreamConsumer(sessionId).resetToIdle()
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
            message: serializedGuidance,
          })
          updateChatSession(sessionId, (session) =>
            updateSessionWorkspaceContext(session, (contextSession) =>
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

        updateChatSession(sessionId, (session) =>
          updateSessionWorkspaceContext(session, (contextSession) =>
            applyAwaitingInputSubmitToSession(contextSession, userMessage)
          )
        )
        prepareSessionStreamStart(sessionId, {
          htmlArtifactProtocolEnabled: hasHtmlArtifactPromptFeature(
            sessionForStreamingChecks.promptFeatures
          ),
        })
        markSessionStreaming(streamScopeId, true)

        try {
          await provideChatExecutionInput({
            sessionId,
            answer: normalizedText,
          })
        } catch (error) {
          handleExecutionFailureForSession(streamScopeId, error)
        }
        return
      }

      if (!shouldAppendUserMessage) return

      const externalRemoteSelected = currentSession.selectedProvider === WebRemoteProviderId
      const externalBridgeStatus = externalRemoteSelected
        ? await rendererIpc.chat.externalAgent
            .getExternalAgentBridgeStatus({ sessionId })
            .catch(() => null)
        : null
      const externalBridgeConnected = Boolean(
        externalBridgeStatus?.ok && externalBridgeStatus.data.binding?.sessionId === sessionId
      )

      // 环境回合上下文冻结：同步读内存快照（发送路径零 IO），排除用户删掉的 delta，
      // anchors 六条件判定后把最终文本追加进 serialized.textBlocks，receipt 随消息持久化。
      const userMessageId = genId()
      const turnContextFreeze = freezeTurnContextForSend({
        snapshot: readTurnContextSnapshot(sessionId),
        dismissedDeltaIds: submission.dismissedTurnContextDeltaIds ?? [],
        space: sessionSpace,
        contextViewId: toNullable(currentSession.contextView?.id),
        history: currentSession.messages,
        messageId: userMessageId,
      })
      const userMessage = applyTurnContextFreezeToMessage(
        createUserMessage(
          submission,
          normalizedText,
          optionalWhenLazy(submission.isGuidance, () => 'sent'),
          createRunScope(),
          userMessageId
        ),
        turnContextFreeze
      )
      const nextMessages = [...currentSession.messages, userMessage]
      const requestPayload = serializeMessages(nextMessages)

      // 会话执行模式粘性：省略时回落会话上次生效值；同时把本次生效值写回会话,
      // 作为后续 hook send 省略 config 时的回落默认（「省略字段回落 session 默认」契约）。
      const effectivePromptFeatures = pureChatMode
        ? []
        : (submission.promptFeatures ?? currentSession.promptFeatures)

      prepareSessionStreamStart(sessionId, {
        // 流式 <artifact> 协议解析随本次生效 feature 开关(曾写死 false 致协议全局失效)。
        htmlArtifactProtocolEnabled: hasHtmlArtifactPromptFeature(effectivePromptFeatures),
      })
      markSessionStreaming(streamScopeId, true)
      updateChatSession(sessionId, (session) =>
        updateSessionWorkspaceContext(session, (contextSession) =>
          applyOptimisticUserMessageToSession(
            { ...contextSession, promptFeatures: effectivePromptFeatures },
            userMessage
          )
        )
      )

      if (externalRemoteSelected && !externalBridgeConnected) {
        handleExecutionFailureForSession(
          streamScopeId,
          new AppError(
            'UNAVAILABLE',
            '已选择“网页远程 / ChatGPT Web”，请先点击输入框旁的插头图标完成配对。'
          )
        )
        return
      }

      const activeWorkspaceContext = [currentSession].find(
        (context) => context.id === activeMemberSessionId
      )
      try {
        await prepareWorkspaceForOutboundMessage(sessionId, {
          ensureWorkspacePayloadsHydrated: ensureSessionWorkspacePayloadsHydrated,
          activeWorkspaceContextRootPath: effectiveWorkspaceRoot,
          activeWorkspaceContextBrowserSiteUrl: activeWorkspaceContext?.browserSiteUrl,
          activeWorkspaceContextSpace: sessionSpace,
          workspaceRootApi: rendererIpc.workspace,
        })
      } catch (error) {
        handleExecutionFailureForSession(streamScopeId, error)
        return
      }

      // 本回合开始前自动捕获工作区 + 对话边界检查点，用于之后的线性回退。
      const checkpointId = genId()
      const checkpointLabel = buildCheckpointLabel(
        submission.summary || normalizedText,
        userMessage.timestamp
      )
      const checkpointBoundaryCount = currentSession.messages.length
      let checkpointCapture: Awaited<ReturnType<typeof captureWorkspaceCheckpoint>>
      try {
        checkpointCapture = await runWorkspaceMutationQueued(() =>
          captureWorkspaceCheckpoint({
            sessionId,
            checkpointId,
            label: checkpointLabel,
            rootPath: effectiveWorkspaceRoot,
          })
        )
      } catch (error) {
        handleExecutionFailureForSession(streamScopeId, error)
        return
      }

      if (wasChatStreamUserAborted(sessionId)) {
        void deleteWorkspaceCheckpoints(sessionId, [
          { checkpointId, snapshot: checkpointCapture.snapshot },
        ])
        return
      }

      updateChatSession(sessionId, (session) =>
        updateSessionWorkspaceContext(session, (contextSession) =>
          applySendStartToSession(contextSession, nextMessages, submission.summary)
        )
      )
      setPendingClientRequest(streamScopeId, requestPayload)

      updateChatSession(sessionId, (current) =>
        updateSessionWorkspaceContext(current, (session) => {
          const { timeline, evicted } = appendCheckpoint(session.checkpoints, {
            id: checkpointId,
            label: checkpointLabel,
            createdAt: userMessage.timestamp,
            messageCount: checkpointBoundaryCount,
            cutoffTimestamp: userMessage.timestamp,
            workspaceSnapshot: checkpointCapture.snapshot,
            workspaceSupported: checkpointCapture.supported,
          })
          if (!evicted.isEmpty) {
            void deleteWorkspaceCheckpoints(
              sessionId,
              evicted.map((entry) => ({
                checkpointId: entry.id,
                snapshot: entry.workspaceSnapshot,
              }))
            )
          }
          // 标志位：首个捕获到 git 根时记录其一，表示此会话支持文件级检查点回退。
          const sourceRoot =
            effectiveWorkspaceRoot ||
            session.workspaceSourceRoot ||
            toNullable(checkpointCapture.snapshot.roots.first?.root)
          return { ...session, checkpoints: timeline, workspaceSourceRoot: sourceRoot }
        })
      )

      void sendChatExecutionRequest({
        sessionId,
        workspaceRoot: effectiveWorkspaceRoot || undefined,
        messages: requestPayload,
        modelContextView: buildModelContextViewPayload(currentSession, nextMessages),
        sessionLineage: buildSessionLineageContext(currentSession, {
          activeCheckpointId: checkpointId,
          cutoffTimestamp: userMessage.timestamp,
        }),
        locale,
        provider: toOptionalProvider(currentSession.selectedProvider),
        goalMode: isSystemSpace ? false : (submission.goalMode ?? currentSession.goalMode),
        space: sessionSpace,
        pureChatMode,
        model: currentSession.selectedModel || undefined,
        runProfile: pureChatMode
          ? 'auto'
          : submission.runProfile === 'expanded' && !featureAccess.experimentalFeatures
            ? 'balanced'
            : submission.runProfile,
        reasoningLevel: submission.thinkingDepth,
        promptFeatures: effectivePromptFeatures,
        selectedSkillIds: pureChatMode ? [] : submission.selectedSkillIds,
        agentSurfaceId: toNullable(submission.agentSurfaceId),
        developerContext: toNullable(submission.developerContext),
        turnContextReceipt: toNullable(turnContextFreeze?.turnContext.receipt),
      }).catch((error) => {
        setPendingClientRequest(streamScopeId, null)
        handleExecutionFailureForSession(streamScopeId, error)
      })
    }
  )
}
