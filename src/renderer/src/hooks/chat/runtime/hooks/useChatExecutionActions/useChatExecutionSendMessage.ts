import { normalizeExecutionModes } from '@velaros/ipc/protocol'
import type { AppLocale, ChatSendContextView } from '@velaros/ipc/protocol'
import {
  first,
  isBlank,
  isEmpty,
  isNumber,
  isPresent,
  Log,
  optionalWhen,
  optionalWhenLazy,
  toNullable,
} from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import type { ChatProviderId } from '@velaros-ai/model/contracts'

import { WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'
import { isUnboundSpace } from '@components/business/workspace/workspaceSpaceDescriptors'
import { useMemoizedFn } from '@hooks/ahooks'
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
import {
  chatStore,
  getChatState,
  setQueuedChatSubmissionsBySession,
  updateChatSession,
} from '@hooks/chat/runtime/models/chatStore'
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
import { prepareWorkspaceForOutboundMessage } from '@hooks/workspace/sessionWorkspace/chatSessionWorkspaceBridge'
import { rendererIpc } from '@/ipc'
import { useCloudFeatureAccess } from '@/runtime/account/CloudAccountContext'
import { hasDesktopHtmlArtifactPromptFeature } from '@/runtime/conversation/desktopPromptFeaturePolicy'

import { resumeQueuedSubmissionsForSession } from '../useChat/pure'
import { isCurrentPreparedSubmission } from '../../../state/session/chatSubmissionLifecycle.pure'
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
  formatChatErrorMessage,
  makeTextBlock,
  resolveLatestMessageRunScope,
  resolveNewUserMessageConversationKind,
  serializeMessages,
  shouldContinueInterruptedConversation,
} from '../../../state/session/chatSessionState'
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
}

interface ChatExecutionSendPorts {
  prepareWorkspace: typeof prepareWorkspaceForOutboundMessage
  sendRequest: typeof sendChatExecutionRequest
  provideGuidance: typeof provideChatExecutionGuidance
  provideInput: typeof provideChatExecutionInput
}

type ChatExecutionSendMessage = (
  submission: ChatComposerSubmission,
  options?: { sessionId?: LooseOptional<string> }
) => Promise<boolean>

/** 可注入外部副作用的发送用例；React 与回归测试使用同一条准入路径。 */
export function createChatExecutionSendMessage(
  {
    locale,
    prepareSessionStreamStart,
    discardSessionStreamState,
    enqueueDeferredSubmission,
    ensureSessionWorkspacePayloadsHydrated,
    markSessionStreaming,
    setPendingClientRequest,
    handleExecutionFailureForSession,
  }: UseChatExecutionSendMessageParams,
  options: {
    experimentalFeatures?: boolean
    ports?: Partial<ChatExecutionSendPorts>
  } = {}
): ChatExecutionSendMessage {
  const ports: ChatExecutionSendPorts = {
    prepareWorkspace: prepareWorkspaceForOutboundMessage,
    sendRequest: sendChatExecutionRequest,
    provideGuidance: provideChatExecutionGuidance,
    provideInput: provideChatExecutionInput,
    ...options.ports,
  }
  const send: ChatExecutionSendMessage = async (submission, target) => {
    const state = getChatState()
    const placeholder = chatStore.getState().placeholder?.session
    const targetSessionId = target?.sessionId?.trim()
    const currentSession = isPresent(target?.sessionId)
      ? (state.sessions.find((session) => session.id === targetSessionId) ??
        (placeholder?.id === targetSessionId ? placeholder : undefined))
      : (getActiveSession(state) ?? placeholder)
    if (!currentSession) return false
    const sessionId = currentSession.id
    if (currentSession.runtime.status === 'stopping') return false
    const normalizedText = submission.displayText.trim()
    const effectiveWorkspaceRoot =
      submission.workspaceRootOverride?.trim() || currentSession.rootPath
    const sessionSpace =
      submission.space ??
      (effectiveWorkspaceRoot
        ? WorkspaceSpaceKind.Project
        : (currentSession.space ?? WorkspaceSpaceKind.Project))
    const isSystemSpace = isUnboundSpace(sessionSpace)
    const hasAttachments =
      !isEmpty(submission.attachments) ||
      (!!submission.serialized.imageAttachments && !isEmpty(submission.serialized.imageAttachments))
    const hasSerializedText = !isEmpty(submission.serialized.textBlocks)
    const shouldAppendUserMessage = !isBlank(normalizedText) || hasAttachments || hasSerializedText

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
      hasStaleUserAbortForFreshSend(sessionForStreamingChecks, wasChatStreamUserAborted(sessionId))
    ) {
      getChatStreamConsumer(sessionId).resetToIdle()
    }

    const hasActiveStream = activeWorkspaceContextStreamActive && !streamClaimIsStale
    if (submission.isGuidance && !hasActiveStream) return false
    if (hasActiveStream && !isAwaitingInputRunStatus(sessionForStreamingChecks.runtime.status)) {
      if (!shouldAppendUserMessage) return false

      if (activeWorkspaceContextStreamActive && submission.isGuidance) {
        const message = createUserMessage(
          submission,
          normalizedText,
          'sent',
          resolveLatestMessageRunScope(sessionForStreamingChecks.messages)
        )
        const [serializedGuidance] = serializeMessages([message])
        if (!serializedGuidance) return false

        try {
          await ports.provideGuidance({ sessionId, message: serializedGuidance })
          updateChatSession(sessionId, (session) =>
            applyGuidanceAcceptedToSession(session, message)
          )
          return true
        } catch (error) {
          updateChatSession(sessionId, (session) =>
            session.runtime.lastRunStartedAt === currentSession.runtime.lastRunStartedAt
              ? {
                  ...session,
                  runtime: {
                    ...session.runtime,
                    lastError: formatChatErrorMessage(AppError.from(error), locale),
                  },
                }
              : session
          )
          return false
        }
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
      return true
    }

    if (isAwaitingInputRunStatus(sessionForStreamingChecks.runtime.status)) {
      if (isBlank(normalizedText)) return false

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
        await ports.provideInput({
          sessionId,
          answer: normalizedText,
        })
        return true
      } catch (error) {
        handleExecutionFailureForSession(sessionId, error)
        return false
      }
    }

    if (!shouldAppendUserMessage) return false

    const continuesInterruptedRun = shouldContinueInterruptedConversation(sessionForStreamingChecks)
    const continuedRunScope = resolveLatestMessageRunScope(sessionForStreamingChecks.messages)

    const userMessageId = genId()
    const userMessage = createUserMessage(
      submission,
      normalizedText,
      optionalWhenLazy(submission.isGuidance || continuesInterruptedRun, () => 'sent'),
      createRunScope(genRunId(), continuesInterruptedRun ? continuedRunScope.turnId : undefined),
      userMessageId,
      continuesInterruptedRun
    )
    const nextMessages = [...currentSession.messages, userMessage]
    const requestPayload = serializeMessages(nextMessages)

    // 会话能力/模式粘性：省略时回落会话上次生效值；同时把本次生效值写回会话,
    // 作为后续 hook send 省略 config 时的回落默认（「省略字段回落 session 默认」契约）。
    const effectivePromptFeatures = submission.promptFeatures ?? currentSession.promptFeatures
    const effectivePlanMode = submission.planMode ?? currentSession.planMode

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

    const stillPreparing = () =>
      isCurrentPreparedSubmission(
        getChatState().sessions.find((entry) => entry.id === sessionId),
        userMessage.id
      )
    try {
      await ports.prepareWorkspace(sessionId, {
        ensureWorkspacePayloadsHydrated: ensureSessionWorkspacePayloadsHydrated,
        activeWorkspaceContextRootPath: effectiveWorkspaceRoot,
        activeWorkspaceContextBrowserSiteUrl: currentSession.browserSiteUrl,
        activeWorkspaceContextSpace: sessionSpace,
        spaceSelectionApi: rendererIpc,
      })
    } catch (error) {
      if (stillPreparing()) handleExecutionFailureForSession(sessionId, error)
      return false
    }
    if (!stillPreparing() || wasChatStreamUserAborted(sessionId)) return false

    updateChatSession(sessionId, (session) =>
      applySendStartToSession(session, nextMessages, submission.summary)
    )
    setPendingClientRequest(sessionId, requestPayload)

    updateChatSession(sessionId, (session) => ({
      ...session,
      workspaceSourceRoot: effectiveWorkspaceRoot || session.workspaceSourceRoot,
    }))

    // 目标模式的最终生效值算一次，Velar 侧与引擎覆盖项共用——两处各算一次必然分家。
    const effectiveGoalMode = isSystemSpace
      ? false
      : (submission.goalMode ?? currentSession.goalMode)
    try {
      await ports.sendRequest({
        sessionId,
        workspaceRoot: effectiveWorkspaceRoot || undefined,
        messages: requestPayload,
        modelContextView: buildModelContextViewPayload(currentSession, nextMessages),
        sessionLineage: buildSessionLineageContext(currentSession, {
          cutoffTimestamp: userMessage.timestamp,
        }),
        locale,
        provider: toOptionalProvider(currentSession.selectedProvider),
        // 执行模式轴出线形态：renderer 的两个布尔在这里投影成内核规范数组。
        executionModes: normalizeExecutionModes([
          ...(effectiveGoalMode ? ['goal'] : []),
          ...(effectivePlanMode ? ['plan'] : []),
        ]),
        space: sessionSpace,
        model: currentSession.selectedModel || undefined,
        runProfile:
          submission.runProfile === 'expanded' && !options.experimentalFeatures
            ? 'balanced'
            : submission.runProfile,
        reasoningLevel: submission.thinkingDepth,
        promptFeatures: effectivePromptFeatures,
        agentSurfaceId: toNullable(submission.agentSurfaceId),
        developerContext: toNullable(submission.developerContext),
        // 外部引擎覆盖项：目标模式取**本次真正生效**的值（preflight 可能改过它），其余格
        // 原样带过去。Velar 执行链会话里主进程整格不读，因此无需在这里判「是不是引擎会话」。
        engineOverrides: optionalWhen(isPresent(submission.engineOverrides), {
          ...submission.engineOverrides,
          goalMode: effectiveGoalMode,
          planMode: effectivePlanMode,
        }),
      })
      updateChatSession(sessionId, (session) =>
        session.runtime.pendingSubmissionId === userMessage.id
          ? { ...session, runtime: { ...session.runtime, pendingSubmissionId: undefined } }
          : session
      )
      setQueuedChatSubmissionsBySession((queue) =>
        resumeQueuedSubmissionsForSession(queue, sessionId)
      )
      return true
    } catch (error) {
      const latest = getChatState().sessions.find((entry) => entry.id === sessionId)
      if (latest?.runtime.pendingSubmissionId !== userMessage.id) return false
      setPendingClientRequest(sessionId, null)
      if (stillPreparing()) handleExecutionFailureForSession(sessionId, error)
      return false
    }
  }
  return async (submission, target) => {
    try {
      return await send(submission, target)
    } catch (error) {
      Log.tag('ChatSubmission').warn('聊天输入未被接收', { error })
      return false
    }
  }
}

export function useChatExecutionSendMessage(
  params: UseChatExecutionSendMessageParams
): ChatExecutionSendMessage {
  const featureAccess = useCloudFeatureAccess()
  return useMemoizedFn(
    createChatExecutionSendMessage(params, {
      experimentalFeatures: featureAccess.experimentalFeatures,
    })
  )
}
