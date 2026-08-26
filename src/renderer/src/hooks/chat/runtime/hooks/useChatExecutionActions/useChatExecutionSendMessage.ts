import { normalizeExecutionModes } from '@velaros-ai/agent/chat'
import type { AppLocale, ChatSendContextView } from '@velaros-ai/agent/protocol'
import {
  first,
  isBlank,
  isEmpty,
  isNumber,
  isPresent,
  optionalWhen,
  optionalWhenLazy,
  toNullable,
} from '@velaros-ai/core'
import type { ChatProviderId } from '@velaros-ai/model/contracts'

import { WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'
import { isUnboundSpace } from '@components/business/workspace/workspaceSpaceDescriptors'
import { useMemoizedFn } from '@hooks/ahooks'
import {
  captureProjectCheckpoint,
  deleteProjectCheckpoints,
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
  isChatStreamActive,
  wasChatStreamUserAborted,
} from '@hooks/chat/runtime/models/chatStreamingStore'
import type {
  ChatComposerSubmission,
  ChatMessage,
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
import { hasDesktopHtmlArtifactPromptFeature } from '@/runtime/conversation/desktopPromptFeaturePolicy'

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
  resolveLatestMessageRunScope,
  resolveNewUserMessageConversationKind,
  serializeMessages,
  shouldContinueInterruptedConversation,
} from '../../../state/session/chatSessionState'
import {
  appendCheckpoint,
  buildCheckpointLabel,
  resolveAbsoluteMessageIndex,
} from '../../../state/session/conversationCheckpoints.pure'
import { buildSessionLineageContext } from '../useChat/pure'

function createUserMessage(
  submission: ChatComposerSubmission,
  normalizedText: string,
  guidanceStatus?: ChatMessage['guidanceStatus'],
  scope: Pick<ChatMessage, 'runId' | 'turnId'> = {},
  id: string = genId(),
  continuesInterruptedRun = false
): ChatMessage {
  return {
    id,
    role: 'user',
    conversationKind: resolveNewUserMessageConversationKind(
      !!submission.isGuidance,
      continuesInterruptedRun
    ),
    runId: scope.runId,
    turnId: scope.turnId,
    blocks: isBlank(normalizedText) ? [] : [makeTextBlock(normalizedText)],
    attachments: optionalWhen(!isEmpty(submission.attachments), submission.attachments),
    browserElementSelections: optionalWhenLazy(
      submission.browserElementSelections && !isEmpty(submission.browserElementSelections),
      () => [...submission.browserElementSelections!]
    ),
    serialized: submission.serialized,
    guidanceStatus,
    timestamp: Date.now(),
  }
}

function createRunScope(
  runId = genRunId(),
  continuedTurnId?: LooseOptional<string>
): Pick<ChatMessage, 'runId' | 'turnId'> {
  return {
    runId,
    turnId: continuedTurnId?.trim() || runId,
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
      // 目标会话：显式 sessionId（hook / 后台 surface 投递）优先，缺席才落到当前活跃会话。
      // 显式 id 找不到时**刻意**回落活跃会话而非静默丢弃：投递失败比发错会话更难被用户察觉。
      const targetSessionId = toNullable(options?.sessionId?.trim())
      const currentSession =
        (targetSessionId
          ? getChatState().sessions.find((session) => session.id === targetSessionId)
          : null) ?? getActiveSession(getChatState())
      const sessionId = currentSession.id
      const normalizedText = submission.displayText.trim()
      const effectiveWorkspaceRoot =
        submission.workspaceRootOverride?.trim() || currentSession.rootPath
      const sessionSpace =
        submission.space ??
        (effectiveWorkspaceRoot
          ? WorkspaceSpaceKind.Project
          : (currentSession.space ?? WorkspaceSpaceKind.Project))
      const isSystemSpace = isUnboundSpace(sessionSpace)
      // pureChatMode 与 space 解耦：纯聊天是独立开关（剥离提示特性/技能/agent），
      // 与「在哪个工作区」无关。System 工作区默认仍是完整 Agent。
      const pureChatMode =
        submission.pureChatMode ??
        (submission.workspaceRootOverride ? false : currentSession.pureChatMode)
      const hasAttachments =
        !isEmpty(submission.attachments) ||
        (!!submission.serialized.imageAttachments &&
          !isEmpty(submission.serialized.imageAttachments))
      const hasSerializedText = !isEmpty(submission.serialized.textBlocks)
      const shouldAppendUserMessage =
        !isBlank(normalizedText) || hasAttachments || hasSerializedText

      // 会话仍声称在跑（未过期的 stream claim）但底层流与缓冲都已不存在 → 孤儿声明，修复后放行发送。
      const orphanStreamClaim =
        !hasStaleStreamClaim(currentSession) &&
        !isChatStreamActive(sessionId) &&
        !chatStreamingStore.streamSessions.has(sessionId)

      const sessionForStreamingChecks = orphanStreamClaim
        ? repairOrphanStreamingClaim(currentSession)
        : currentSession

      if (orphanStreamClaim) {
        discardSessionStreamState(sessionId)
        updateChatSession(sessionId, repairOrphanStreamingClaim)
      }

      const activeWorkspaceContextStreamActive = isChatStreamActive(sessionId)
      const streamClaimIsStale =
        activeWorkspaceContextStreamActive && hasStaleStreamClaim(sessionForStreamingChecks)

      if (streamClaimIsStale) {
        discardSessionStreamState(sessionId)
        updateChatSession(sessionId, clearInactiveStreamingFlag)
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
            resolveLatestMessageRunScope(sessionForStreamingChecks.messages)
          )
          const [serializedGuidance] = serializeMessages([message])
          if (!serializedGuidance) return

          await provideChatExecutionGuidance({
            sessionId,
            message: serializedGuidance,
          })
          updateChatSession(sessionId, (session) =>
            applyGuidanceAcceptedToSession(session, message)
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
        if (isBlank(normalizedText)) return

        const userMessage: ChatMessage = {
          id: genId(),
          role: 'user',
          conversationKind: 'interaction-reply',
          ...resolveLatestMessageRunScope(sessionForStreamingChecks.messages),
          blocks: [makeTextBlock(normalizedText)],
          timestamp: Date.now(),
        }

        updateChatSession(sessionId, (session) =>
          applyAwaitingInputSubmitToSession(session, userMessage)
        )
        prepareSessionStreamStart(sessionId, {
          htmlArtifactProtocolEnabled: hasDesktopHtmlArtifactPromptFeature(
            sessionForStreamingChecks.promptFeatures
          ),
        })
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

      const continuesInterruptedRun = shouldContinueInterruptedConversation(
        sessionForStreamingChecks
      )
      const continuedRunScope = resolveLatestMessageRunScope(
        sessionForStreamingChecks.messages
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
          optionalWhenLazy(submission.isGuidance || continuesInterruptedRun, () => 'sent'),
          createRunScope(
            genRunId(),
            continuesInterruptedRun ? continuedRunScope.turnId : undefined
          ),
          userMessageId,
          continuesInterruptedRun
        ),
        turnContextFreeze
      )
      const nextMessages = [...currentSession.messages, userMessage]
      const requestPayload = serializeMessages(nextMessages)

      // 会话能力/模式粘性：省略时回落会话上次生效值；同时把本次生效值写回会话,
      // 作为后续 hook send 省略 config 时的回落默认（「省略字段回落 session 默认」契约）。
      const effectivePromptFeatures = pureChatMode
        ? []
        : (submission.promptFeatures ?? currentSession.promptFeatures)
      const effectivePlanMode = pureChatMode
        ? false
        : (submission.planMode ?? currentSession.planMode)

      prepareSessionStreamStart(sessionId, {
        // 流式 <artifact> 协议解析随本次生效 feature 开关(曾写死 false 致协议全局失效)。
        htmlArtifactProtocolEnabled: hasDesktopHtmlArtifactPromptFeature(effectivePromptFeatures),
      })
      markSessionStreaming(sessionId, true)
      updateChatSession(sessionId, (session) =>
        applyOptimisticUserMessageToSession(
          { ...session, promptFeatures: effectivePromptFeatures, planMode: effectivePlanMode },
          userMessage
        )
      )

      try {
        await prepareWorkspaceForOutboundMessage(sessionId, {
          ensureWorkspacePayloadsHydrated: ensureSessionWorkspacePayloadsHydrated,
          activeWorkspaceContextRootPath: effectiveWorkspaceRoot,
          activeWorkspaceContextBrowserSiteUrl: currentSession.browserSiteUrl,
          activeWorkspaceContextSpace: sessionSpace,
          spaceSelectionApi: rendererIpc,
        })
      } catch (error) {
        handleExecutionFailureForSession(sessionId, error)
        return
      }

      // 本回合开始前自动捕获工作区 + 对话边界检查点，用于之后的线性回退。
      const checkpointId = genId()
      const checkpointLabel = buildCheckpointLabel(
        submission.summary || normalizedText,
        userMessage.timestamp
      )
      // 绝对下标：分页会话的 messages 只是尾窗，用相对长度记边界会让回退选点整体偏移。
      const checkpointBoundaryCount = resolveAbsoluteMessageIndex(
        currentSession.messagePaging,
        currentSession.messages.length
      )
      let checkpointCapture: Awaited<ReturnType<typeof captureProjectCheckpoint>>
      try {
        checkpointCapture = await runWorkspaceMutationQueued(() =>
          captureProjectCheckpoint({
            sessionId,
            checkpointId,
            label: checkpointLabel,
            rootPath: effectiveWorkspaceRoot,
          })
        )
      } catch (error) {
        handleExecutionFailureForSession(sessionId, error)
        return
      }

      if (wasChatStreamUserAborted(sessionId)) {
        void deleteProjectCheckpoints(sessionId, [
          { checkpointId, snapshot: checkpointCapture.snapshot },
        ])
        return
      }

      updateChatSession(sessionId, (session) =>
        applySendStartToSession(session, nextMessages, submission.summary)
      )
      setPendingClientRequest(sessionId, requestPayload)

      updateChatSession(sessionId, (session) => {
        const { timeline, evicted } = appendCheckpoint(session.checkpoints, {
          id: checkpointId,
          label: checkpointLabel,
          createdAt: userMessage.timestamp,
          messageCount: checkpointBoundaryCount,
          captureMessageCount: checkpointBoundaryCount,
          cutoffTimestamp: userMessage.timestamp,
          workspaceSnapshot: checkpointCapture.snapshot,
          workspaceSupported: checkpointCapture.supported,
        })
        if (!isEmpty(evicted)) {
          void deleteProjectCheckpoints(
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
          toNullable(first(checkpointCapture.snapshot.roots)?.root)
        return { ...session, checkpoints: timeline, workspaceSourceRoot: sourceRoot }
      })

      // 目标模式的最终生效值算一次，Velar 侧与引擎覆盖项共用——两处各算一次必然分家。
      const effectiveGoalMode = isSystemSpace
        ? false
        : (submission.goalMode ?? currentSession.goalMode)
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
        goalMode: effectiveGoalMode,
        // 执行模式轴出线形态：renderer 的两个布尔在这里投影成内核规范数组。
        // 只有这一个投影点——`goalMode` 仍随行是给尚未改读新轴的旧路径兜底（内核取并集，幂等）。
        executionModes: normalizeExecutionModes([
          ...(effectiveGoalMode ? ['goal'] : []),
          ...(effectivePlanMode ? ['plan'] : []),
        ]),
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
        // 外部引擎覆盖项：目标模式取**本次真正生效**的值（preflight 可能改过它），其余格
        // 原样带过去。Velar 执行链会话里主进程整格不读，因此无需在这里判「是不是引擎会话」。
        engineOverrides: optionalWhen(isPresent(submission.engineOverrides), {
          ...submission.engineOverrides,
          goalMode: effectiveGoalMode,
          planMode: effectivePlanMode,
        }),
        turnContextReceipt: toNullable(turnContextFreeze?.turnContext.receipt),
      }).catch((error) => {
        setPendingClientRequest(sessionId, null)
        handleExecutionFailureForSession(sessionId, error)
      })
    }
  )
}
