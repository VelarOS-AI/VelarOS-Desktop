import type { AppLocale } from '@velaros/ipc/protocol'
import { normalizeExecutionModes } from '@velaros/ipc/protocol'
import { useMemoizedFn } from 'ahooks'

import {
  isBlank,
  isEmpty,
  isPresent,
  Log,
  optionalWhen,
  optionalWhenLazy,
} from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'
import type { ChatProviderId } from '@velaros-ai/velaros/model/contracts'

import { WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'
import { userFacingError } from '@shared/UserFacingError'
import { isUnboundSpace } from '@/components/business/workspace/workspaceSpaceDescriptors'
import { teamCatalogStore } from '@/features/teams/teamCatalogStore'
import {
  provideChatExecutionGuidance,
  sendChatExecutionRequest,
} from '@/hooks/chat/runtime/ipc/chatExecutionIpcEffects'
import {
  clearInactiveStreamingFlag,
  hasStaleStreamClaim,
  hasStaleUserAbortForFreshSend,
  isAwaitingInteractionRunStatus,
  isChatSessionBusy,
  repairOrphanStreamingClaim,
} from '@/hooks/chat/runtime/models/chatRuntimeLifecycle'
import {
  chatStore,
  getChatState,
  getDisplayedChatSession,
  setQueuedChatSubmissionsBySession,
  updateChatSession,
} from '@/hooks/chat/runtime/models/chatStore'
import {
  chatStreamingStore,
  getChatStreamConsumer,
  isChatStreamActive,
  wasChatStreamUserAborted,
} from '@/hooks/chat/runtime/models/chatStreamingStore'
import type {
  ChatComposerSubmission,
  ChatMessage,
  QueuedChatSubmission,
} from '@/hooks/chat/runtime/models/chatTypes'
import { prepareWorkspaceForOutboundMessage } from '@/hooks/workspace/sessionWorkspace/chatSessionWorkspaceBridge'
import { rendererIpc } from '@/ipc'

import {
  applyGuidanceAcceptedToSession,
  applyOptimisticUserMessageToSession,
  applySendStartToSession,
} from '../../../state/session/chatExecutionActions'
import { flushSessionToDisk } from '../../../state/session/chatSessionDiskIO'
import { genId, genRunId, makeTextBlock } from '../../../state/session/chatSessionFactories'
import {
  formatChatErrorMessage,
  resolveLatestMessageRunScope,
  resolveNewUserMessageConversationKind,
  serializeUserMessage,
  shouldContinueInterruptedConversation,
} from '../../../state/session/chatSessionMessageState'
import { isCurrentPreparedSubmission } from '../../../state/session/chatSubmissionLifecycle.pure'
import { resumeQueuedSubmissionsForSession } from '../useChat/pure'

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

function toOptionalProvider(provider: Nullable<ChatProviderId>): ChatProviderId | undefined {
  return optionalWhenLazy(isPresent(provider), () => provider as ChatProviderId)
}

interface UseChatExecutionSendMessageParams {
  locale: AppLocale
  prepareSessionStreamStart: (sessionId: string) => void
  discardSessionStreamState: (sessionId: string) => void
  enqueueDeferredSubmission: (queued: QueuedChatSubmission) => void
  markSessionStreaming: (sessionId: string, streaming: boolean) => void
  handleExecutionFailureForSession: (sessionId: string, error: any) => void
}

interface ChatExecutionSendPorts {
  flushHistory: typeof flushSessionToDisk
  prepareWorkspace: typeof prepareWorkspaceForOutboundMessage
  sendRequest: typeof sendChatExecutionRequest
  provideGuidance: typeof provideChatExecutionGuidance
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
    markSessionStreaming,
    handleExecutionFailureForSession,
  }: UseChatExecutionSendMessageParams,
  options: { ports?: Partial<ChatExecutionSendPorts> } = {}
): ChatExecutionSendMessage {
  const ports: ChatExecutionSendPorts = {
    flushHistory: flushSessionToDisk,
    prepareWorkspace: prepareWorkspaceForOutboundMessage,
    sendRequest: sendChatExecutionRequest,
    provideGuidance: provideChatExecutionGuidance,
    ...options.ports,
  }
  const send: ChatExecutionSendMessage = async (submission, target) => {
    const snapshot = chatStore.getState()
    const state = snapshot.chat
    const placeholder = snapshot.placeholder?.session
    const targetSessionId = target?.sessionId?.trim()
    const currentSession = isPresent(target?.sessionId)
      ? (state.sessions.find((session) => session.id === targetSessionId) ??
        (placeholder?.id === targetSessionId ? placeholder : undefined))
      : getDisplayedChatSession(snapshot)
    if (!currentSession) return false
    const sessionId = currentSession.id
    const teamDescriptor =
      currentSession.folderId === null
        ? teamCatalogStore
            .getState()
            .catalog?.teams.flatMap((team) => team.sessions)
            .find((descriptor) => descriptor.id === sessionId)
        : undefined
    if (
      currentSession.folderId === null &&
      (!teamDescriptor || (teamDescriptor.purpose === 'task' && !isChatSessionBusy(currentSession)))
    ) {
      const failure = userFacingError(
        'CONFLICT',
        'Task execution must be dispatched from the registered team task.',
        { key: 'errors.team.taskDispatchRequired' }
      )
      updateChatSession(sessionId, (session) => ({
        ...session,
        runtime: { ...session.runtime, lastError: formatChatErrorMessage(failure, locale) },
      }))
      return false
    }
    if (currentSession.personId === undefined) {
      const failure = userFacingError(
        'VALIDATION',
        'Create a workspace or person work session before starting an execution.',
        { key: 'errors.people.personRequired' }
      )
      Log.tag('ChatSubmission').warn('尚未创建工作区或人员会话，不能发起执行', {
        sessionId,
        error: failure,
      })
      // 只为已有记录显示准入错误；更新占位会话会将其实体化。
      if (state.sessions.some((session) => session.id === sessionId))
        updateChatSession(sessionId, (session) => ({
          ...session,
          runtime: { ...session.runtime, lastError: formatChatErrorMessage(failure, locale) },
        }))
      return false
    }
    if (currentSession.runtime.status === 'stopping') return false
    const normalizedText = submission.displayText.trim()
    const effectiveWorkspaceRoot =
      submission.workspaceRootOverride?.trim() || currentSession.rootPath
    const sessionSpace =
      submission.space ??
      currentSession.space ??
      (effectiveWorkspaceRoot ? WorkspaceSpaceKind.Project : WorkspaceSpaceKind.System)
    const isSystemSpace = isUnboundSpace(sessionSpace)
    const hasAttachments =
      !isEmpty(submission.attachments) ||
      (!!submission.serialized.imageAttachments && !isEmpty(submission.serialized.imageAttachments))
    const hasSerializedText = !isEmpty(submission.serialized.textBlocks)
    const shouldAppendUserMessage = !isBlank(normalizedText) || hasAttachments || hasSerializedText

    // 会话仍声称在跑（未过期的 stream claim）但底层流与缓冲都已不存在 → 孤儿声明，修复后放行发送。
    const awaitingInteraction = isAwaitingInteractionRunStatus(currentSession.runtime.status)
    const orphanStreamClaim =
      !awaitingInteraction &&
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
    if (submission.isGuidance && !hasActiveStream && !awaitingInteraction) return false
    if (hasActiveStream || awaitingInteraction) {
      if (!shouldAppendUserMessage) return false

      if (submission.isGuidance || awaitingInteraction) {
        const message = createUserMessage(
          { ...submission, isGuidance: true },
          normalizedText,
          'sent',
          resolveLatestMessageRunScope(sessionForStreamingChecks.messages)
        )
        try {
          if (awaitingInteraction) {
            prepareSessionStreamStart(sessionId)
            markSessionStreaming(sessionId, true)
          }
          await ports.provideGuidance({ sessionId, message: serializeUserMessage(message) })
          updateChatSession(sessionId, (session) =>
            applyGuidanceAcceptedToSession(session, message)
          )
          return true
        } catch (error) {
          Log.tag('ChatSubmission').warn('运行中补充的话未被接收', {
            error: AppError.getMessage(error),
          })
          const latest = getChatState().sessions.find((entry) => entry.id === sessionId)
          if (
            awaitingInteraction &&
            latest?.runtime.lastRunStartedAt === currentSession.runtime.lastRunStartedAt &&
            isAwaitingInteractionRunStatus(latest.runtime.status)
          )
            markSessionStreaming(sessionId, false)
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

    // 模式粘性：省略时回落会话上次生效值；同时把本次生效值写回会话，作为后续 hook send 省略
    // config 时的回落默认（「省略字段回落 session 默认」契约）。
    const effectivePlanMode = submission.planMode ?? currentSession.planMode

    prepareSessionStreamStart(sessionId)
    markSessionStreaming(sessionId, true)
    updateChatSession(sessionId, (session) =>
      applyOptimisticUserMessageToSession({ ...session, planMode: effectivePlanMode }, userMessage)
    )

    const stillPreparing = () =>
      isCurrentPreparedSubmission(
        getChatState().sessions.find((entry) => entry.id === sessionId),
        userMessage.id
      )
    try {
      await ports.prepareWorkspace(sessionId, {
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

    updateChatSession(sessionId, (session) => applySendStartToSession(session, submission.summary))

    updateChatSession(sessionId, (session) => ({
      ...session,
      workspaceSourceRoot: effectiveWorkspaceRoot || session.workspaceSourceRoot,
    }))

    // 目标模式的最终生效值只算这一次。
    const effectiveGoalMode = isSystemSpace
      ? false
      : (submission.goalMode ?? currentSession.goalMode)
    try {
      await ports.flushHistory(sessionId)
      if (!stillPreparing() || wasChatStreamUserAborted(sessionId)) return false
      await ports.sendRequest({
        sessionId,
        personId: currentSession.personId,
        workspaceRoot: effectiveWorkspaceRoot || undefined,
        message: serializeUserMessage(userMessage),
        locale,
        provider: toOptionalProvider(currentSession.selectedProvider),
        // 执行模式轴出线形态：renderer 的两个布尔在这里投影成内核规范数组。
        executionModes: normalizeExecutionModes([
          ...(effectiveGoalMode ? ['goal'] : []),
          ...(effectivePlanMode ? ['plan'] : []),
        ]),
        space: sessionSpace,
        model: currentSession.selectedModel || undefined,
        reasoningLevel: submission.thinkingDepth,
        features: currentSession.personId === null ? submission.features : undefined,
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
  return useMemoizedFn(createChatExecutionSendMessage(params))
}
