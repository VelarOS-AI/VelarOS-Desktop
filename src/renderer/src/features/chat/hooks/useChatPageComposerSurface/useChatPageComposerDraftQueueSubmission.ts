/**
 * 草稿状态、进程通信与组件桥接、草稿队列、发送交互和恢复消息接线。
 * 这里集中组装组合器提交路径的各个子钩子，避免页面表面层直接感知细节。
 */
import { useEffect, useMemo, useState } from 'react'

import { normalizePromptFeatures } from '@velaros/core/constants/promptFeatures'
import { WorkspaceSpaceKind } from '@velaros/core/constants/workspaceSpaces'
import type {
  ChatMessage,
  ChatPromptFeatureId,
  ChatProviderId,
  UserActionCard,
  UserActionCardResult,
} from '@velaros/core/types'

import { useHtmlArtifactRepairBridge } from '@hooks/chat/bridges/useHtmlArtifactRepairBridge'
import { usePromptFeaturesEnabledBridge } from '@hooks/chat/bridges/usePromptFeaturesEnabledBridge'
import { useWidgetPromptBridge } from '@hooks/chat/bridges/useWidgetPromptBridge'
import { useWorkspaceSwitchContinueBridge } from '@hooks/chat/bridges/useWorkspaceSwitchContinueBridge'
import { useChatComposerDraftState } from '@hooks/chat/composer/useChatComposerDraftState'
import { useChatComposerOptions } from '@hooks/chat/composer/useChatComposerOptions'
import { useChatComposerSubmission } from '@hooks/chat/composer/useChatComposerSubmission'
import { useGoalModePreflight } from '@hooks/chat/composer/useGoalModePreflight'
import { usePlanModePreflight } from '@hooks/chat/composer/usePlanModePreflight'
import {
  type QueuedComposerDraft,
  useQueuedComposerDrafts,
} from '@hooks/chat/composer/useQueuedComposerDrafts'
import { useLatest, useMemoizedFn, useMonotonicAsyncRequest } from '@hooks/generic'
import { useWorkbenchChatActionBridge } from '@/features/workbench'

import type { UseChatPageComposerSurfaceParams } from './composerSurfaceParams'
import { createPreflightDecisionPendingMessage } from './pendingPreflightDecisionMessage.pure'
import { useChatPageComposerDraftInteractions } from './useChatPageComposerDraftInteractions'
import { useChatPageComposerMonotonicSessionSync } from './useChatPageComposerMonotonicSessionSync'
import { useChatPageComposerRestoreMessage } from './useChatPageComposerRestoreMessage'

export interface UseChatPageComposerDraftQueueSubmissionReturn {
  canUseOrchestrator: boolean
  composerModeControls: {
    pureChatMode: boolean
    setPureChatMode?: (enabled: boolean) => void
  }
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
  isPlanModePreflightPending: boolean
  planModePreflightCard: Nullable<UserActionCard>
  preflightDecisionMessages: ChatMessage[]
  restoreMessageToInput: (message: Nullable<ChatMessage>) => Promise<void>
  resolvePlanModePreflightCard: (result: UserActionCardResult) => void
  returnQueuedComposerDraftToInput: (id: string) => void
  submitAwaitingInput: (answer: string) => Promise<void>
}

function mergeLockedPromptFeatures(
  promptFeatures: readonly ChatPromptFeatureId[],
  lockedPromptFeatures: readonly ChatPromptFeatureId[]
): ChatPromptFeatureId[] {
  return normalizePromptFeatures([...promptFeatures, ...lockedPromptFeatures])
}

export function resolveChatComposerWorkspaceContextDraftScopeKey(session: {
  id: string
  activeWorkspaceContextId?: LooseOptional<string>
}): string {
  const workspaceContextId = session.activeWorkspaceContextId?.trim() ?? ''
  if (workspaceContextId.isBlank) return session.id

  return `${session.id}:workspace:${workspaceContextId}`
}

export function useChatPageComposerDraftQueueSubmission({
  clearPreflightNotice,
  config,
  currentSession,
  isModelSaving,
  isStreaming,
  locale,
  lockedPromptFeatures = [],
  messages,
  providerRuntimeConfigs,
  queuedMessages,
  runtime,
  sendMessage,
  agentSurfaceId = null,
  developerContext = null,
  setSessionGoalMode,
  setSessionPureChatMode,
  setSessionModelSelection,
  skills,
  validateBeforeSend,
}: UseChatPageComposerSurfaceParams): UseChatPageComposerDraftQueueSubmissionReturn {
  const { abandonInFlightRequests, completeIfActive, isActive, start } = useMonotonicAsyncRequest()
  const composerDraftScopeKey = resolveChatComposerWorkspaceContextDraftScopeKey(currentSession)

  useChatPageComposerMonotonicSessionSync(composerDraftScopeKey, abandonInFlightRequests)

  const isAwaitingConfirmation = runtime.status === 'awaiting-confirmation'
  const isAwaitingInput = runtime.status === 'awaiting-input'
  const isAwaitingInteraction = isAwaitingConfirmation || isAwaitingInput
  const hasActiveRun = isStreaming || runtime.status === 'running'
  const hasDeferredQueuedMessages = queuedMessages.length > 0
  const canQueueComposerDraft = hasActiveRun && !isAwaitingInteraction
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
    skills,
  })

  const activeProjectRoot = currentSession.projectRef?.trim() || null
  const activeOrchestratorProjectKey =
    currentSession.space === WorkspaceSpaceKind.Project && !currentSession.pureChatMode
      ? activeProjectRoot?.trim() || currentSession.projectRef?.trim() || null
      : null
  const composerDraft = useChatComposerDraftState({
    defaultGoalMode: currentSession.goalMode,
    enabledSkillIds: composerOptions.enabledSkillIds,
    isAwaitingInput,
    orchestratorScopeKey: activeOrchestratorProjectKey,
    scopeId: composerDraftScopeKey,
  })
  const composerDraftLatest = useLatest(composerDraft)
  const { draft } = composerDraft
  const canUseOrchestrator = isPresent(activeOrchestratorProjectKey)
  const resolveLockedPromptFeatures = useMemoizedFn(
    (promptFeatures: readonly ChatPromptFeatureId[]): ChatPromptFeatureId[] =>
      mergeLockedPromptFeatures(promptFeatures, lockedPromptFeatures)
  )

  const setComposerGoalMode = useMemoizedFn((enabled: typeof draft.goalMode) => {
    setSessionGoalMode(enabled)
    composerDraft.setGoalMode(enabled)
  })
  const setPureChatMode = useMemoizedFn((enabled: boolean): void => {
    if (!setSessionPureChatMode) return

    setSessionPureChatMode(enabled)
    if (!enabled) return

    composerDraft.setPromptFeatures([])
    composerDraft.setGoalMode(false)
    composerDraft.setSelectedSkillIds([])
  })
  const workbenchActionBridge = useWorkbenchChatActionBridge({
    messages,
    onDraftHandoff: composerDraft.appendPrompt,
    runtime,
    sessionId: currentSession.id,
  })

  useWidgetPromptBridge({
    clearPreflightNotice,
    isAwaitingInteraction,
    locale,
    onFallbackDraft: composerDraft.replaceWithPrompt,
    sendMessage,
    validateBeforeSend,
  })

  useHtmlArtifactRepairBridge({
    clearPreflightNotice,
    isStreaming,
    locale,
    messages: currentSession.messages,
    runtimeStatus: runtime.status,
    sendMessage,
    validateBeforeSend,
  })

  const planModePreflight = usePlanModePreflight({
    enabled: agentSurfaceId !== 'memory-manager',
    locale,
    scopeKey: composerDraftScopeKey,
  })
  const goalModePreflight = useGoalModePreflight({
    enabled: agentSurfaceId !== 'memory-manager',
    locale,
    scopeKey: composerDraftScopeKey,
  })
  const planModePreflightCard =
    goalModePreflight.goalModePreflightCard ?? planModePreflight.planModePreflightCard
  const preflightDecisionMessages = useMemo(
    () =>
      planModePreflightCard && pendingPreflightDecisionMessage
        ? [pendingPreflightDecisionMessage]
        : [],
    [pendingPreflightDecisionMessage, planModePreflightCard]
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
      promptFeatures,
      goalMode,
    }: {
      input: string
      promptFeatures: ChatPromptFeatureId[]
      goalMode: boolean
    }): Promise<{
      promptFeatures: ChatPromptFeatureId[]
      goalMode: boolean
    }> => {
      const resolvedGoalMode = await goalModePreflight.resolveGoalModeBeforeSend({
        input,
        goalMode,
      })
      const resolvedPromptFeatures = await planModePreflight.resolvePromptFeaturesBeforeSend({
        input,
        promptFeatures,
      })

      return {
        promptFeatures: resolvedPromptFeatures,
        goalMode: resolvedGoalMode,
      }
    }
  )

  const { submitComposerDraft, submitAwaitingInput } = useChatComposerSubmission({
    clearPreflightNotice,
    locale,
    onWorkbenchActionDispatched: workbenchActionBridge.markActionRunDispatched,
    resolveComposerOptionsBeforeSend,
    sendMessage,
    validateBeforeSend,
  })

  const handlePromptFeaturesEnabled = useMemoizedFn(
    async (promptFeatures: ChatPromptFeatureId[]): Promise<void> => {
      composerDraft.enablePromptFeatures(promptFeatures)
    }
  )

  usePromptFeaturesEnabledBridge({
    onPromptFeaturesEnabled: handlePromptFeaturesEnabled,
    sessionId: currentSession.id,
    workspaceContextId: currentSession.activeWorkspaceContextId,
  })

  // 批准整体切换工作区后自动续跑：发一条 guidance 消息，让 agent 在新工作区继续之前暂停的任务。
  const handleWorkspaceSwitchedContinue = useMemoizedFn(
    async ({ targetPath }: { targetPath: string }): Promise<void> => {
      const text = `已切换到工作区「${targetPath}」。请在新工作区继续执行之前因切换工作区而暂停的任务。`
      await sendMessage({
        displayText: text,
        summary: text.truncate(160),
        attachments: [],
        isGuidance: true,
        serialized: { role: 'user', textBlocks: [text], toolCalls: [] },
      })
    }
  )

  useWorkspaceSwitchContinueBridge({
    onContinue: handleWorkspaceSwitchedContinue,
    sessionId: currentSession.id,
    workspaceContextId: currentSession.activeWorkspaceContextId,
  })

  const submitQueuedComposerDraft = useMemoizedFn(
    (item: QueuedComposerDraft): Promise<boolean> =>
      submitComposerDraft({
        input: item.value,
        files: item.files,
        browserElementSelections: item.browserElementSelections,
        isGuidance: true,
        orchestratorMode: canUseOrchestrator ? item.orchestratorMode : 'off',
        runProfile: item.runProfile,
        thinkingDepth: item.thinkingDepth,
        promptFeatures: resolveLockedPromptFeatures(item.promptFeatures),
        goalMode: item.goalMode,
        selectedSkillIds: item.selectedSkillIds,
        virtualPasteReferences: item.virtualPasteReferences,
        workbenchActionRunId: item.workbenchActionRunId,
        agentSurfaceId: item.agentSurfaceId,
        developerContext: item.developerContext,
      })
  )

  const queuedComposerDrafts = useQueuedComposerDrafts({
    isRunBlocked: hasActiveRun || hasDeferredQueuedMessages || isAwaitingInteraction,
    scopeId: composerDraftScopeKey,
    submitDraft: submitQueuedComposerDraft,
  })
  const queuedDrafts = queuedComposerDrafts.drafts

  const { guideQueuedComposerDraft, handleSend, returnQueuedComposerDraftToInput } =
    useChatPageComposerDraftInteractions({
      draft,
      canQueueComposerDraft,
      canUseOrchestrator,
      composerDraftLatest,
      developerContext,
      agentSurfaceId,
      queuedComposerDrafts,
      resolvePromptFeatures: resolveLockedPromptFeatures,
      submitComposerDraft,
      workbenchActionBridge,
      onPendingPreflightDecision: showPendingPreflightDecision,
      onPendingPreflightDecisionSettled: clearPendingPreflightDecision,
    })

  const restoreMessageToInput = useChatPageComposerRestoreMessage({
    sessionId: currentSession.id,
    composerDraftLatest,
    monotonic: { start, completeIfActive, isActive },
  })

  return {
    canUseOrchestrator,
    composerModeControls: {
      pureChatMode: currentSession.pureChatMode,
      setPureChatMode: optionalWhen(isPresent(setSessionPureChatMode), setPureChatMode),
    },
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
    isPlanModePreflightPending:
      planModePreflight.isPlanModePreflightPending || goalModePreflight.isGoalModePreflightPending,
    planModePreflightCard,
    preflightDecisionMessages,
    restoreMessageToInput,
    resolvePlanModePreflightCard: (result) => {
      goalModePreflight.resolveGoalModePreflightCard(result)
      planModePreflight.resolvePlanModePreflightCard(result)
    },
    returnQueuedComposerDraftToInput,
    submitAwaitingInput,
  }
}
