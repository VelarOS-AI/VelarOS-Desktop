/**
 * 草稿状态、进程通信与组件桥接、草稿队列、发送交互和恢复消息接线。
 * 这里集中组装组合器提交路径的各个子钩子，避免页面表面层直接感知细节。
 */
import { useEffect, useMemo, useState } from 'react'

import {
  filterPromptFeaturesForWorkspace,
  normalizePromptFeatures,
} from '@velaros/core/constants/promptFeatures'
import type {
  AgentDeveloperContext,
  AgentSurfaceId,
  ChatMessage,
  ChatPromptFeatureId,
  ChatProviderId,
  UserActionCard,
  UserActionCardResult,
} from '@velaros/core/types'

import { usePromptFeaturesEnabledBridge } from '@hooks/chat/bridges/usePromptFeaturesEnabledBridge'
import { useWidgetPromptBridge } from '@hooks/chat/bridges/useWidgetPromptBridge'
import { useChatComposerDraftState } from '@hooks/chat/composer/useChatComposerDraftState'
import { useChatComposerOptions } from '@hooks/chat/composer/useChatComposerOptions'
import { useChatComposerSubmission } from '@hooks/chat/composer/useChatComposerSubmission'
import { useGoalModePreflight } from '@hooks/chat/composer/useGoalModePreflight'
import { usePlanModePreflight } from '@hooks/chat/composer/usePlanModePreflight'
import {
  type QueuedComposerDraft,
  useQueuedComposerDrafts,
} from '@hooks/chat/composer/useQueuedComposerDrafts'
import {
  isChatInteractionAwaiting,
  isChatInteractionRunActive,
  resolveChatInteractionState,
} from '@hooks/chat/runtime/models/chatRuntimeLifecycle'
import type { ChatFolderSurfaceScope } from '@hooks/chat/runtime/models/chatTypes'
import { consumePendingDisabledPromptFeatures } from '@hooks/chat/runtime/models/pendingDisabledPromptFeatures'
import { useLatest, useMemoizedFn, useMonotonicAsyncRequest } from '@hooks/generic'
// PERF GUARD: 必须从 leaf 引入；@/features/workbench barrel 会把完整 Standalone Workbench、
// editor 和全部 hooks 一起带进 Chat composer 的启动模块图。
import { useWorkbenchChatActionBridge } from '@/features/workbench/hooks/useWorkbenchChatActionBridge'
import {
  normalizeWorkbenchChatHandoffProjectRoot,
  type WorkbenchChatDraftHandoff,
} from '@/features/workbench/models/actions/workbenchChatDraftHandoff'

import type { UseChatPageComposerSurfaceParams } from './composerSurfaceParams'
import { createPreflightDecisionPendingMessage } from './pendingPreflightDecisionMessage.pure'
import { useChatPageComposerDraftInteractions } from './useChatPageComposerDraftInteractions'
import { useChatPageComposerMonotonicSessionSync } from './useChatPageComposerMonotonicSessionSync'
import { useChatPageComposerRestoreMessage } from './useChatPageComposerRestoreMessage'
import { useSessionHandoffAutorun } from './useSessionHandoffAutorun'

export interface UseChatPageComposerDraftQueueSubmissionReturn {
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
  continueGoal: (input: string) => Promise<boolean>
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

export function resolveChatComposerWorkspaceContextDraftScopeKey(session: { id: string }): string {
  // member=session：会话即工作区，草稿 scope key 就是 sessionId。
  return session.id
}

interface PendingScopedWorkbenchDraftHandoff {
  targetFolderId: string
  prompt: string
  actionRunId: Nullable<string>
  agentSurfaceId: Nullable<AgentSurfaceId>
  developerContext: Nullable<AgentDeveloperContext>
}

function createWorkbenchChatSurfaceScope(projectRoot: string): ChatFolderSurfaceScope {
  return { surface: 'workbench', projectRoot }
}

export function useChatPageComposerDraftQueueSubmission({
  clearPreflightNotice,
  composerWorkspaceSpace,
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
  startNewChat,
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

  // 单一交互状态：run 推进（流式/运行中）与等待交互互斥，不再各自组合原始信号。
  const interactionState = resolveChatInteractionState(isStreaming, runtime.status)
  const isAwaitingInput = interactionState === 'awaiting-input'
  const isAwaitingInteraction = isChatInteractionAwaiting(interactionState)
  const hasActiveRun = isChatInteractionRunActive(interactionState)
  const hasDeferredQueuedMessages = queuedMessages.length > 0
  const canQueueComposerDraft = hasActiveRun && !isAwaitingInteraction
  const [pendingPreflightDecisionMessage, setPendingPreflightDecisionMessage] =
    useState<Nullable<ChatMessage>>(null)
  const [pendingScopedWorkbenchDraftHandoff, setPendingScopedWorkbenchDraftHandoff] =
    useState<Nullable<PendingScopedWorkbenchDraftHandoff>>(null)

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
    workspaceSpace: composerWorkspaceSpace ?? currentSession.space,
  })

  const composerDraft = useChatComposerDraftState({
    defaultGoalMode: currentSession.goalMode,
    enabledSkillIds: composerOptions.enabledSkillIds,
    isAwaitingInput,
    scopeId: composerDraftScopeKey,
  })
  const composerDraftLatest = useLatest(composerDraft)
  const { draft } = composerDraft
  const activeWorkspaceSpace = composerWorkspaceSpace ?? currentSession.space
  const resolveScopedPromptFeatures = useMemoizedFn(
    (promptFeatures: readonly ChatPromptFeatureId[]): ChatPromptFeatureId[] =>
      filterPromptFeaturesForWorkspace(
        mergeLockedPromptFeatures(promptFeatures, lockedPromptFeatures),
        activeWorkspaceSpace
      )
  )

  useEffect(() => {
    const currentFeatures = composerDraftLatest.current.draft.promptFeatures
    const scopedFeatures = filterPromptFeaturesForWorkspace(currentFeatures, activeWorkspaceSpace)
    if (
      scopedFeatures.length === currentFeatures.length &&
      scopedFeatures.every((feature, index) => feature === currentFeatures[index])
    )
      return
    composerDraftLatest.current.setPromptFeatures(scopedFeatures)
  }, [activeWorkspaceSpace, composerDraftLatest])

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
  const handleScopedWorkbenchDraftHandoff = useMemoizedFn(
    (handoff: WorkbenchChatDraftHandoff): boolean => {
      const projectRoot = normalizeWorkbenchChatHandoffProjectRoot(handoff.projectRoot)
      if (!projectRoot || !startNewChat) return false

      const targetFolderId = startNewChat({
        projectRef: projectRoot,
        surfaceScope: createWorkbenchChatSurfaceScope(projectRoot),
      })
      if (!targetFolderId) return false

      setPendingScopedWorkbenchDraftHandoff({
        targetFolderId,
        prompt: handoff.prompt,
        actionRunId: handoff.actionRunId,
        agentSurfaceId: handoff.agentSurfaceId,
        developerContext: handoff.developerContext,
      })
      return true
    }
  )
  const workbenchActionBridge = useWorkbenchChatActionBridge({
    messages,
    onDraftHandoff: composerDraft.appendPrompt,
    onScopedDraftHandoff: handleScopedWorkbenchDraftHandoff,
    runtime,
    sessionId: currentSession.id,
  })
  useEffect(() => {
    const pending = pendingScopedWorkbenchDraftHandoff
    if (!pending) return
    if (currentSession.folderId !== pending.targetFolderId) return

    composerDraftLatest.current.appendPrompt(pending.prompt)
    workbenchActionBridge.setPendingActionRunId(pending.actionRunId)
    workbenchActionBridge.setPendingAgentSurfaceId(pending.agentSurfaceId)
    workbenchActionBridge.setPendingDeveloperContext(pending.developerContext)
    setPendingScopedWorkbenchDraftHandoff(null)
  }, [
    composerDraftLatest,
    currentSession.folderId,
    pendingScopedWorkbenchDraftHandoff,
    workbenchActionBridge.setPendingActionRunId,
    workbenchActionBridge.setPendingAgentSurfaceId,
    workbenchActionBridge.setPendingDeveloperContext,
  ])

  useWidgetPromptBridge({
    clearPreflightNotice,
    isAwaitingInteraction,
    locale,
    onFallbackDraft: composerDraft.replaceWithPrompt,
    sendMessage,
    validateBeforeSend,
  })

  // HTML artifact 自动修复已彻底移除（2026-07 用户裁定）：曾用 velaros:widget-error 触发一次
  // 可见的引导对话往返修复,但触发信号是 iframe 的任意 window.onerror/unhandledrejection——
  // 渲染正常的页面照样抛良性运行时错误,导致对话被无意义的「异步修复收尾请求」污染。
  // 现改为:渲染真损坏时只在 artifact 卡片上显示不打扰的重试提示（HtmlArtifactBlock）,由用户决定。

  const planModePreflight = usePlanModePreflight({
    enabled: true,
    locale,
    scopeKey: composerDraftScopeKey,
  })
  const goalModePreflight = useGoalModePreflight({
    enabled: true,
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
      const resolvedPromptFeatures = await planModePreflight.resolvePromptFeaturesBeforeSend({
        input,
        promptFeatures,
      })
      const proposalMode = resolvedPromptFeatures.includes('proposal')
      const resolvedGoalMode = proposalMode
        ? false
        : await goalModePreflight.resolveGoalModeBeforeSend({
            input,
            goalMode,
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

  const continueGoal = useMemoizedFn(async (input: string): Promise<boolean> => {
    showPendingPreflightDecision(input)
    try {
      return await submitComposerDraft({
        input,
        files: [],
        browserElementSelections: [],
        virtualPasteReferences: [],
        runProfile: draft.runProfile,
        thinkingDepth: draft.thinkingDepth,
        promptFeatures: resolveScopedPromptFeatures(draft.promptFeatures),
        goalMode: true,
        selectedSkillIds: draft.selectedSkillIds,
        workbenchActionRunId: null,
        agentSurfaceId: toNullable(agentSurfaceId),
        developerContext,
      })
    } finally {
      clearPendingPreflightDecision()
    }
  })

  const handlePromptFeaturesEnabled = useMemoizedFn(
    async (promptFeatures: ChatPromptFeatureId[]): Promise<void> => {
      composerDraft.enablePromptFeatures(
        filterPromptFeaturesForWorkspace(promptFeatures, activeWorkspaceSpace)
      )
    }
  )
  const handlePromptFeaturesDisabled = useMemoizedFn(
    async (promptFeatures: ChatPromptFeatureId[]): Promise<void> => {
      const disabled = new Set(promptFeatures)
      composerDraft.setPromptFeatures(
        composerDraftLatest.current.draft.promptFeatures.filter((feature) => !disabled.has(feature))
      )
      // 活跃会话即时清完顺手核销待办账本,避免用户手动重开后被切换时的消费再次剥除。
      consumePendingDisabledPromptFeatures(currentSession.id)
    }
  )

  usePromptFeaturesEnabledBridge({
    onPromptFeaturesEnabled: handlePromptFeaturesEnabled,
    onPromptFeaturesDisabled: handlePromptFeaturesDisabled,
    sessionId: currentSession.id,
  })

  // 非活跃会话的宿主关停(如后台批准方案)不经过上面的事件桥——切进该会话时消费待办
  // 账本,把 feature 从草稿剥除(一次性:随后用户手动重开不受影响)。保证「方案批准后,
  // 下次对话自动退出方案模式」对后台完成的会话同样成立。
  useEffect(() => {
    const pending = consumePendingDisabledPromptFeatures(composerDraftScopeKey)
    if (pending.isEmpty) return
    const disabled = new Set(pending)
    composerDraftLatest.current.setPromptFeatures(
      composerDraftLatest.current.draft.promptFeatures.filter((feature) => !disabled.has(feature))
    )
  }, [composerDraftScopeKey, composerDraftLatest])

  const submitQueuedComposerDraft = useMemoizedFn(
    (item: QueuedComposerDraft): Promise<boolean> =>
      submitComposerDraft({
        input: item.value,
        files: item.files,
        browserElementSelections: item.browserElementSelections,
        isGuidance: true,
        runProfile: item.runProfile,
        thinkingDepth: item.thinkingDepth,
        promptFeatures: resolveScopedPromptFeatures(item.promptFeatures),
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

  const submitHandoffSeedPrompt = useMemoizedFn(
    (prompt: string): Promise<boolean> =>
      submitComposerDraft({
        input: prompt,
        files: [],
        browserElementSelections: [],
        isGuidance: false,
        runProfile: draft.runProfile,
        thinkingDepth: draft.thinkingDepth,
        promptFeatures: resolveScopedPromptFeatures(draft.promptFeatures),
        goalMode: draft.goalMode,
        selectedSkillIds: draft.selectedSkillIds,
        virtualPasteReferences: [],
        workbenchActionRunId: null,
        agentSurfaceId,
        developerContext,
      })
  )

  useSessionHandoffAutorun({
    sessionId: currentSession.id,
    canAutorun: !hasActiveRun && !isAwaitingInteraction && !hasDeferredQueuedMessages,
    submitPrompt: submitHandoffSeedPrompt,
    prefillPrompt: composerDraft.replaceWithPrompt,
  })

  const { guideQueuedComposerDraft, handleSend, returnQueuedComposerDraftToInput } =
    useChatPageComposerDraftInteractions({
      draft,
      canQueueComposerDraft,
      composerDraftLatest,
      developerContext,
      agentSurfaceId,
      queuedComposerDrafts,
      resolvePromptFeatures: resolveScopedPromptFeatures,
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
    continueGoal,
    restoreMessageToInput,
    resolvePlanModePreflightCard: (result) => {
      goalModePreflight.resolveGoalModePreflightCard(result)
      planModePreflight.resolvePlanModePreflightCard(result)
    },
    returnQueuedComposerDraftToInput,
    submitAwaitingInput,
  }
}
