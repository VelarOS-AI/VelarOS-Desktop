/**
 * 草稿状态、进程通信与组件桥接、草稿队列、发送交互和恢复消息接线。
 * 这里集中组装组合器提交路径的各个子钩子，避免页面表面层直接感知细节。
 */
import { useEffect, useMemo, useState } from 'react'
import type { UserActionCard, UserActionCardResult } from '@velaros/ipc/protocol'
import type { ChatProviderId } from '@velaros-ai/model/contracts'

import { useWidgetPromptBridge } from '@hooks/chat/bridges/useWidgetPromptBridge'
import { submitWidgetPrompt } from '@hooks/chat/bridges/widgetPromptSubmission.pure'
import { useChatComposerDraftState } from '@hooks/chat/composer/useChatComposerDraftState'
import { useChatComposerOptions } from '@hooks/chat/composer/useChatComposerOptions'
import { useChatComposerSubmission } from '@hooks/chat/composer/useChatComposerSubmission'
import { useGoalModePreflight } from '@hooks/chat/composer/useGoalModePreflight'
import {
  type QueuedComposerDraft,
  useQueuedComposerDrafts,
} from '@hooks/chat/composer/useQueuedComposerDrafts'
import {
  isChatInteractionAwaiting,
  isChatInteractionRunActive,
  resolveChatInteractionState,
} from '@hooks/chat/runtime/models/chatRuntimeLifecycle'
import type { ChatMessage } from '@hooks/chat/runtime/models/chatTypes'
import { useLatest, useMemoizedFn, useMonotonicAsyncRequest } from '@hooks/generic'
import { useCloudAccount } from '@/runtime/account/CloudAccountContext'

import type { UseChatPageComposerSurfaceParams } from './composerSurfaceParams'
import { createPreflightDecisionPendingMessage } from './pendingPreflightDecisionMessage.pure'
import { useChatPageComposerDraftInteractions } from './useChatPageComposerDraftInteractions'
import { useChatPageComposerMonotonicSessionSync } from './useChatPageComposerMonotonicSessionSync'
import { useChatPageComposerRestoreMessage } from './useChatPageComposerRestoreMessage'

export interface UseChatPageComposerDraftQueueSubmissionReturn {
  composerDraft: ReturnType<typeof useChatComposerDraftState> & {
    scopeKey: string
  }
  composerOptions: ReturnType<typeof useChatComposerOptions>
  handleSend: ReturnType<typeof useChatPageComposerDraftInteractions>['handleSend']
  isAwaitingInput: boolean
  isAwaitingInteraction: boolean
  isStreaming: boolean
  queuedComposerDrafts: ReturnType<typeof useQueuedComposerDrafts>
  queuedDrafts: QueuedComposerDraft[]
  guideQueuedComposerDraft: (id: string) => Promise<void>
  isPreflightPending: boolean
  preflightUserActionCard: Nullable<UserActionCard>
  preflightDecisionMessages: ChatMessage[]
  continueGoal: (input: string) => Promise<boolean>
  restoreMessageToInput: (message: Nullable<ChatMessage>) => Promise<void>
  resolvePreflightUserActionCard: (result: UserActionCardResult) => void
  returnQueuedComposerDraftToInput: (id: string) => void
  submitAwaitingInput: (answer: string) => Promise<void>
}

function resolveChatComposerWorkspaceContextDraftScopeKey(session: { id: string }): string {
  // member=session：会话即工作区，草稿 scope key 就是 sessionId。
  return session.id
}

export function useChatPageComposerDraftQueueSubmission({
  clearPreflightNotice,
  composerWorkspaceSpace,
  config,
  currentSession,
  isModelSaving,
  isStreaming,
  locale,
  providerRuntimeConfigs,
  queuedMessages,
  runtime,
  sendMessage,
  setSessionGoalMode,
  setSessionModelSelection,
  validateBeforeSend,
}: UseChatPageComposerSurfaceParams): UseChatPageComposerDraftQueueSubmissionReturn {
  const { requestSignIn } = useCloudAccount()
  const { abandonInFlightRequests, completeIfActive, isActive, start } = useMonotonicAsyncRequest()
  const composerDraftScopeKey = resolveChatComposerWorkspaceContextDraftScopeKey(currentSession)

  useChatPageComposerMonotonicSessionSync(composerDraftScopeKey, abandonInFlightRequests)

  // 单一交互状态：run 推进（流式/运行中）与等待交互互斥，不再各自组合原始信号。
  const interactionState = resolveChatInteractionState(isStreaming, runtime.status)
  const isAwaitingInput = interactionState === 'awaiting-input'
  const isAwaitingInteraction = isChatInteractionAwaiting(interactionState)
  const hasActiveRun = isChatInteractionRunActive(interactionState)
  const hasDeferredQueuedMessages = queuedMessages.length > 0
  const canQueueComposerDraft =
    hasActiveRun && !isAwaitingInteraction && runtime.status !== 'stopping'
  const [pendingPreflightDecisionMessage, setPendingPreflightDecisionMessage] =
    useState<Nullable<ChatMessage>>(null)

  const handleComposerModelSelectionChange = useMemoizedFn(
    (provider: ChatProviderId, model: string): void => {
      setSessionModelSelection(provider, model, {
        provider: config.provider,
        model: config.model,
      })
    }
  )

  const composerOptions = useChatComposerOptions({
    config,
    isAwaitingInteraction,
    isModelSaving,
    isStreaming,
    onModelSelectionChange: handleComposerModelSelectionChange,
    providerRuntimeConfigs,
    selectedProvider: currentSession.selectedProvider,
    selectedModel: currentSession.selectedModel,
    workspaceSpace: composerWorkspaceSpace ?? currentSession.space,
  })

  const composerDraft = useChatComposerDraftState({
    defaultGoalMode: currentSession.goalMode,
    isAwaitingInput,
    scopeId: composerDraftScopeKey,
  })
  const composerDraftLatest = useLatest(composerDraft)
  const composerRunStartedAtLatest = useLatest(runtime.lastRunStartedAt)
  const { draft } = composerDraft

  const setComposerGoalMode = useMemoizedFn((enabled: typeof draft.goalMode) => {
    setSessionGoalMode(enabled)
    composerDraft.setGoalMode(enabled)
  })
  const goalModePreflight = useGoalModePreflight({ locale, scopeKey: composerDraftScopeKey })
  const preflightUserActionCard = goalModePreflight.goalModePreflightCard
  const preflightDecisionMessages = useMemo(
    () =>
      preflightUserActionCard && pendingPreflightDecisionMessage
        ? [pendingPreflightDecisionMessage]
        : [],
    [pendingPreflightDecisionMessage, preflightUserActionCard]
  )
  const showPendingPreflightDecision = useMemoizedFn((input: string): void => {
    setPendingPreflightDecisionMessage(
      createPreflightDecisionPendingMessage({
        id: `preflight-decision-${composerDraftScopeKey}-${Date.now()}`,
        input,
        createdAt: Date.now(),
      })
    )
  })
  const clearPendingPreflightDecision = useMemoizedFn((): void => {
    setPendingPreflightDecisionMessage(null)
  })
  useEffect(() => {
    setPendingPreflightDecisionMessage(null)
  }, [composerDraftScopeKey])
  const resolveComposerOptionsBeforeSend = useMemoizedFn(
    async ({
      input,
      goalMode,
      planMode,
    }: {
      input: string
      goalMode: boolean
      planMode: boolean
    }): Promise<{
      goalMode: boolean
      planMode: boolean
    }> => {
      // 模式来自用户选择。任务正文中的领域词（如“计划任务”）不改变执行方式。
      const resolvedGoalMode = await goalModePreflight.resolveGoalModeBeforeSend({
        input,
        goalMode,
      })

      return {
        goalMode: resolvedGoalMode,
        planMode,
      }
    }
  )

  const { submitComposerDraft, submitAwaitingInput } = useChatComposerSubmission({
    sessionId: currentSession.id,
    runStartedAt: runtime.lastRunStartedAt,
    clearPreflightNotice,
    locale,
    resolveComposerOptionsBeforeSend,
    sendMessage,
    validateBeforeSend,
  })

  const submitAuthenticatedComposerDraft = useMemoizedFn(
    async (input: Parameters<typeof submitComposerDraft>[0]): Promise<boolean> => {
      const submittingScope = composerDraftLatest.current.scopeId
      const submittingRunStartedAt = composerRunStartedAtLatest.current
      if (!(await requestSignIn())) return false
      if (
        composerDraftLatest.current.scopeId !== submittingScope ||
        composerRunStartedAtLatest.current !== submittingRunStartedAt
      )
        return false
      return submitComposerDraft(input)
    }
  )

  const continueGoal = useMemoizedFn(async (input: string): Promise<boolean> => {
    showPendingPreflightDecision(input)
    try {
      return await submitAuthenticatedComposerDraft({
        input,
        files: [],
        browserElementSelections: [],
        virtualPasteReferences: [],
        thinkingDepth: draft.thinkingDepth,
        goalMode: true,
        planMode: draft.planMode,
      })
    } finally {
      clearPendingPreflightDecision()
    }
  })

  const submitQueuedComposerDraft = useMemoizedFn((item: QueuedComposerDraft): Promise<boolean> =>
    submitAuthenticatedComposerDraft({
      input: item.value,
      files: item.files,
      browserElementSelections: item.browserElementSelections,
      isGuidance: false,
      thinkingDepth: item.thinkingDepth,
      goalMode: item.goalMode,
      planMode: item.planMode,
      virtualPasteReferences: item.virtualPasteReferences,
    })
  )

  const queuedComposerDrafts = useQueuedComposerDrafts({
    isRunBlocked: hasActiveRun || hasDeferredQueuedMessages || isAwaitingInteraction,
    pauseAutomaticDrain: ['stopping', 'aborted', 'failed'].includes(runtime.status),
    scopeId: composerDraftScopeKey,
    submitDraft: submitQueuedComposerDraft,
  })
  const queuedDrafts = queuedComposerDrafts.drafts

  useWidgetPromptBridge((prompt) => {
    void submitWidgetPrompt({
      draft: {
        value: prompt,
        files: [],
        browserElementSelections: [],
        virtualPasteReferences: [],
        thinkingDepth: draft.thinkingDepth,
        goalMode: draft.goalMode,
        planMode: draft.planMode,
      },
      delivery: isAwaitingInteraction || runtime.status === 'stopping' ? 'paused' : 'current',
      queue: queuedComposerDrafts,
      submit: (item) =>
        submitAuthenticatedComposerDraft({
          ...item,
          input: item.value,
          isGuidance: canQueueComposerDraft,
        }),
    })
  })

  const { guideQueuedComposerDraft, handleSend, returnQueuedComposerDraftToInput } =
    useChatPageComposerDraftInteractions({
      draft,
      canQueueComposerDraft,
      canGuideCurrentTask: canQueueComposerDraft,
      composerDraftLatest,
      queuedComposerDrafts,
      submitComposerDraft: submitAuthenticatedComposerDraft,
      onPendingPreflightDecision: showPendingPreflightDecision,
      onPendingPreflightDecisionSettled: clearPendingPreflightDecision,
    })

  const restoreMessageToInput = useChatPageComposerRestoreMessage({
    sessionId: currentSession.id,
    composerDraftLatest,
    monotonic: { start, completeIfActive, isActive },
  })

  return {
    composerDraft: {
      ...composerDraft,
      scopeKey: composerDraftScopeKey,
      setGoalMode: setComposerGoalMode,
    },
    composerOptions,
    handleSend,
    isAwaitingInput,
    isAwaitingInteraction,
    isStreaming,
    queuedComposerDrafts,
    queuedDrafts,
    guideQueuedComposerDraft,
    isPreflightPending: goalModePreflight.isGoalModePreflightPending,
    preflightUserActionCard,
    preflightDecisionMessages,
    continueGoal,
    restoreMessageToInput,
    resolvePreflightUserActionCard: (result) => {
      goalModePreflight.resolveGoalModePreflightCard(result)
    },
    returnQueuedComposerDraftToInput,
    submitAwaitingInput,
  }
}
