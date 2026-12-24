/**
 * 草稿状态、进程通信与组件桥接、草稿队列、发送交互和恢复消息接线。
 * 这里集中组装组合器提交路径的各个子钩子，避免页面表面层直接感知细节。
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import type { UserActionCard, UserActionCardResult } from '@velaros/ipc/protocol'
import { useLatest, useMemoizedFn } from 'ahooks'

import type { ChatProviderId } from '@velaros-ai/velaros/model/contracts'

import { DesktopFeatureIds, hasEnabledFeature } from '@/features/features/featureAvailability'
import { useLocalizedFeatureCatalog } from '@/features/features/useLocalizedFeatureCatalog'
import { useWidgetPromptBridge } from '@/hooks/chat/bridges/useWidgetPromptBridge'
import { submitWidgetPrompt } from '@/hooks/chat/bridges/widgetPromptSubmission.pure'
import { useChatComposerDraftState } from '@/hooks/chat/composer/useChatComposerDraftState'
import { useChatComposerOptions } from '@/hooks/chat/composer/useChatComposerOptions'
import { useChatComposerSubmission } from '@/hooks/chat/composer/useChatComposerSubmission'
import { useGoalModePreflight } from '@/hooks/chat/composer/useGoalModePreflight'
import {
  type QueuedComposerDraft,
  useQueuedComposerDrafts,
} from '@/hooks/chat/composer/useQueuedComposerDrafts'
import {
  isChatInteractionAwaiting,
  isChatInteractionRunActive,
  resolveChatInteractionState,
} from '@/hooks/chat/runtime/models/chatRuntimeLifecycle'
import type { ChatMessage } from '@/hooks/chat/runtime/models/chatTypes'

import type { UseChatPageComposerSurfaceParams } from './composerSurfaceParams'
import { createPreflightDecisionPendingMessage } from './pendingPreflightDecisionMessage.pure'
import { useChatPageComposerDraftInteractions } from './useChatPageComposerDraftInteractions'

export interface UseChatPageComposerDraftQueueSubmissionReturn {
  featureCatalog: Nullable<ReturnType<typeof useLocalizedFeatureCatalog>>
  composerDraft: ReturnType<typeof useChatComposerDraftState> & {
    scopeKey: string
  }
  composerOptions: ReturnType<typeof useChatComposerOptions>
  handleSend: ReturnType<typeof useChatPageComposerDraftInteractions>['handleSend']
  isAwaitingInteraction: boolean
  isStreaming: boolean
  queuedComposerDrafts: ReturnType<typeof useQueuedComposerDrafts>
  queuedDrafts: QueuedComposerDraft[]
  guideQueuedComposerDraft: (id: string) => Promise<void>
  isPreflightPending: boolean
  preflightUserActionCard: Nullable<UserActionCard>
  preflightDecisionMessages: ChatMessage[]
  continueGoal: (input: string) => Promise<boolean>
  resolvePreflightUserActionCard: (result: UserActionCardResult) => void
}

export function useChatPageComposerDraftQueueSubmission({
  clearPreflightNotice,
  config,
  currentSession,
  isStreaming,
  locale,
  onOpenModelSettings,
  providerRuntimeConfigs,
  queuedMessages,
  runtime,
  sendMessage,
  setSessionGoalMode,
  setSessionModelSelection,
  validateBeforeSend,
}: UseChatPageComposerSurfaceParams): UseChatPageComposerDraftQueueSubmissionReturn {
  const featureCatalog = useLocalizedFeatureCatalog()
  const composerDraftScopeKey = currentSession.id

  // 单一交互状态：run 推进（流式/运行中）与等待交互互斥，不再各自组合原始信号。
  const interactionState = resolveChatInteractionState(isStreaming, runtime.status)
  const isAwaitingInteraction = isChatInteractionAwaiting(interactionState)
  const hasActiveRun = isChatInteractionRunActive(interactionState)
  const hasDeferredQueuedMessages = queuedMessages.length > 0
  const canQueueComposerDraft =
    hasActiveRun && !isAwaitingInteraction && runtime.status !== 'stopping'
  const [pendingPreflightDecisionMessage, setPendingPreflightDecisionMessage] =
    useState<Nullable<ChatMessage>>(null)

  const handleComposerModelSelectionChange = useCallback(
    (provider: ChatProviderId, model: string): void => {
      setSessionModelSelection(provider, model, { sessionId: composerDraftScopeKey })
    },
    [composerDraftScopeKey, setSessionModelSelection]
  )

  const composerOptions = useChatComposerOptions({
    config,
    onModelSelectionChange: handleComposerModelSelectionChange,
    onOpenModelSettings,
    providerRuntimeConfigs,
    selectedProvider: currentSession.selectedProvider,
    selectedModel: currentSession.selectedModel,
  })

  const composerDraft = useChatComposerDraftState({
    defaultGoalMode: currentSession.goalMode,
    scopeId: composerDraftScopeKey,
  })
  const composerDraftLatest = useLatest(composerDraft)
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
    }: {
      input: string
      goalMode: boolean
    }): Promise<
      Nullable<{
        goalMode: boolean
      }>
    > => {
      // 模式来自用户选择。任务正文中的领域词（如“计划任务”）不改变执行方式。
      const resolvedGoalMode = await goalModePreflight.resolveGoalModeBeforeSend({
        input,
        goalMode,
      })

      if (resolvedGoalMode === null) return null
      return {
        goalMode: resolvedGoalMode,
      }
    }
  )

  const { submitComposerDraft } = useChatComposerSubmission({
    sessionId: currentSession.id,
    runStartedAt: runtime.lastRunStartedAt,
    clearPreflightNotice,
    locale,
    resolveComposerOptionsBeforeSend,
    sendMessage,
    validateBeforeSend: async () => !currentSession.corrupted && (await validateBeforeSend()),
  })

  const continueGoal = useMemoizedFn(async (input: string): Promise<boolean> => {
    showPendingPreflightDecision(input)
    try {
      return await submitComposerDraft({
        input,
        files: [],
        browserElementSelections: [],
        virtualPasteReferences: [],
        thinkingDepth: draft.thinkingDepth,
        features: draft.features,
        goalMode: true,
        planMode: draft.planMode,
      })
    } finally {
      clearPendingPreflightDecision()
    }
  })

  const submitQueuedComposerDraft = useMemoizedFn(
    (item: QueuedComposerDraft): Promise<boolean> =>
      submitComposerDraft({
        input: item.value,
        files: item.files,
        browserElementSelections: item.browserElementSelections,
        isGuidance: false,
        thinkingDepth: item.thinkingDepth,
        features: item.features,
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

  useWidgetPromptBridge(
    hasEnabledFeature(featureCatalog.features, DesktopFeatureIds.visualization),
    (prompt) => {
      void submitWidgetPrompt({
        draft: {
          value: prompt,
          files: [],
          browserElementSelections: [],
          virtualPasteReferences: [],
          thinkingDepth: draft.thinkingDepth,
          features: draft.features,
          goalMode: draft.goalMode,
          planMode: draft.planMode,
        },
        delivery: isAwaitingInteraction || runtime.status === 'stopping' ? 'paused' : 'current',
        queue: queuedComposerDrafts,
        submit: (item) =>
          submitComposerDraft({
            ...item,
            input: item.value,
            isGuidance: canQueueComposerDraft,
          }),
      })
    }
  )

  const { guideQueuedComposerDraft, handleSend } = useChatPageComposerDraftInteractions({
    draft,
    canQueueComposerDraft,
    canGuideCurrentTask: canQueueComposerDraft || isAwaitingInteraction,
    composerDraftLatest,
    queuedComposerDrafts,
    submitComposerDraft,
    onPendingPreflightDecision: showPendingPreflightDecision,
    onPendingPreflightDecisionSettled: clearPendingPreflightDecision,
  })

  return {
    featureCatalog,
    composerDraft: {
      ...composerDraft,
      scopeKey: composerDraftScopeKey,
      setGoalMode: setComposerGoalMode,
    },
    composerOptions,
    handleSend,
    isAwaitingInteraction,
    isStreaming,
    queuedComposerDrafts,
    queuedDrafts,
    guideQueuedComposerDraft,
    isPreflightPending: goalModePreflight.isGoalModePreflightPending,
    preflightUserActionCard,
    preflightDecisionMessages,
    continueGoal,
    resolvePreflightUserActionCard: (result) => {
      goalModePreflight.resolveGoalModePreflightCard(result)
    },
  }
}
