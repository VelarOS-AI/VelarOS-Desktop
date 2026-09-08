/**
 * 草稿状态、进程通信与组件桥接、草稿队列、发送交互和恢复消息接线。
 * 这里集中组装组合器提交路径的各个子钩子，避免页面表面层直接感知细节。
 */
import { useEffect, useMemo, useState } from 'react'
import {
  buildEngineGoalModeCopy,
  buildEngineTurnOverrides,
  type ChatComposerEngineSession,
  resolveEngineComposerSelection,
} from '@agent-engines/renderer/features/chat/buildEngineComposerSurface'
import type {
  AgentDeveloperContext,
  AgentSurfaceId,
  ChatPromptFeatureId,
  UserActionCard,
  UserActionCardResult,
} from '@velaros-ai/agent/protocol'
import { normalizePromptFeatures } from '@velaros-ai/agent/protocol'
import { mergeAgentSurfaceSkillSelection } from '@velaros-ai/agent/protocol'
import { isPresent, optionalWhen, toNullable } from '@velaros-ai/core'
import type { ChatProviderId } from '@velaros-ai/model/contracts'

import { usePromptFeaturesEnabledBridge } from '@hooks/chat/bridges/usePromptFeaturesEnabledBridge'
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
import { filterDesktopPromptFeaturesForScope } from '@/runtime/conversation/desktopPromptFeaturePolicy'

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
  isPreflightPending: boolean
  preflightUserActionCard: Nullable<UserActionCard>
  preflightDecisionMessages: ChatMessage[]
  continueGoal: (input: string) => Promise<boolean>
  restoreMessageToInput: (message: Nullable<ChatMessage>) => Promise<void>
  resolvePreflightUserActionCard: (result: UserActionCardResult) => void
  returnQueuedComposerDraftToInput: (id: string) => void
  submitAwaitingInput: (answer: string) => Promise<void>
}

function mergeLockedPromptFeatures(
  promptFeatures: readonly ChatPromptFeatureId[],
  lockedPromptFeatures: readonly ChatPromptFeatureId[]
): ChatPromptFeatureId[] {
  return normalizePromptFeatures([...promptFeatures, ...lockedPromptFeatures])
}

function resolveChatComposerWorkspaceContextDraftScopeKey(session: { id: string }): string {
  // member=session：会话即工作区，草稿 scope key 就是 sessionId。
  return session.id
}

export function useChatPageComposerDraftQueueSubmission(
  {
    clearPreflightNotice,
    composerWorkspaceSpace,
    config,
    currentSession,
    isModelSaving,
    isStreaming,
    locale,
    lockedPromptFeatures = [],
    providerRuntimeConfigs,
    queuedMessages,
    runtime,
    sendMessage,
    agentSurfaceId = null,
    productSkillIds = [],
    surfaceContextBlock,
    developerContext = null,
    setSessionGoalMode,
    setSessionPureChatMode,
    setSessionModelSelection,
    skills,
    validateBeforeSend,
  }: UseChatPageComposerSurfaceParams,
  engineSession: ChatComposerEngineSession
): UseChatPageComposerDraftQueueSubmissionReturn {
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
  const composerRunStartedAtLatest = useLatest(runtime.lastRunStartedAt)
  const { draft } = composerDraft
  const resolveSelectedSkillIds = useMemoizedFn((skillIds: readonly string[]): string[] =>
    currentSession.pureChatMode ? [] : mergeAgentSurfaceSkillSelection(skillIds, productSkillIds)
  )
  const activeWorkspaceSpace = composerWorkspaceSpace ?? currentSession.space
  const resolveScopedPromptFeatures = useMemoizedFn(
    (promptFeatures: readonly ChatPromptFeatureId[]): ChatPromptFeatureId[] =>
      filterDesktopPromptFeaturesForScope(
        mergeLockedPromptFeatures(promptFeatures, lockedPromptFeatures),
        activeWorkspaceSpace
      )
  )

  useEffect(() => {
    const currentFeatures = composerDraftLatest.current.draft.promptFeatures
    const scopedFeatures = filterDesktopPromptFeaturesForScope(
      currentFeatures,
      activeWorkspaceSpace
    )
    if (
      scopedFeatures.length === currentFeatures.length &&
      scopedFeatures.every((feature, index) => feature === currentFeatures[index])
    )
      return
    composerDraftLatest.current.setPromptFeatures(scopedFeatures)
  }, [activeWorkspaceSpace, composerDraftLatest])

  // 引擎会话本轮生效的选择（模型 / 推理档 / 闭集档），按所选模型的取值域钳制过一次。
  // 与渲染装配（buildEngineComposerSurface）**调用同一个纯函数、传同一组入参**：
  // 显示的档必须等于真跑的档，见 resolveEngineComposerSelection 的判决。
  //
  // `goalMode` 只喂给 `buildEngineTurnOverrides` 自己那格（发送 payload 的逐条消息档），
  // 不再参与 `resolveEngineComposerSelection` 的解析——三个发送入口的 goalMode 各不相同
  // （直发用 draft.goalMode、排队草稿用它自己那条的、目标续跑恒 true），因此仍按参数传入而不缓存。
  const resolveEngineTurnOverrides = useMemoizedFn((goalMode: boolean, planMode: boolean) =>
    buildEngineTurnOverrides({
      active: engineSession.active,
      selection:
        engineSession.capabilities.status === 'ready'
          ? resolveEngineComposerSelection(engineSession.capabilities, draft.engineOverrides)
          : null,
      goalMode,
      planMode,
    })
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
  // 排队草稿退回输入框时保留其 Agent 表面与开发上下文。
  const [pendingAgentSurfaceId, setPendingAgentSurfaceId] = useState<Nullable<AgentSurfaceId>>(null)
  const [pendingSurfaceContextBlock, setPendingSurfaceContextBlock] =
    useState<Nullable<string>>(null)
  const [pendingDeveloperContext, setPendingDeveloperContext] =
    useState<Nullable<AgentDeveloperContext>>(null)
  const queuedDraftContextBridge = {
    pendingAgentSurfaceId,
    pendingSurfaceContextBlock,
    pendingDeveloperContext,
    setPendingAgentSurfaceId,
    setPendingSurfaceContextBlock,
    setPendingDeveloperContext,
  }

  // HTML artifact 自动修复已彻底移除（2026-07 用户裁定）：曾用预览错误事件触发一次
  // 可见的引导对话往返修复,但触发信号是 iframe 的任意 window.onerror/unhandledrejection——
  // 渲染正常的页面照样抛良性运行时错误,导致对话被无意义的「异步修复收尾请求」污染。
  // 现改为:渲染真损坏时只在 artifact 卡片上显示不打扰的重试提示（HtmlArtifactBlock）,由用户决定。

  // 目标模式的发送前询问卡只在这条会话**真的提供**目标模式时才有意义：引擎会话按声明判
  // （声明还没到 = 先不问），否则会弹一张「要不要开目标模式」而输入区里根本没有这个开关。
  const isGoalModeOffered = engineSession.active
    ? engineSession.capabilities.status === 'ready' &&
      isPresent(engineSession.capabilities.capabilities.goalMode)
    : true
  // 卡上的文案与输入区开关**同一份来源**：引擎会话里 Velar 那句「不会按时间或步骤上限提前停下，
  // 可能运行很久并消耗大量 token 和费用」是反的——两家的原生档本轮都只读。
  const engineGoalModeCopy = buildEngineGoalModeCopy(engineSession.capabilities, locale)
  const goalModePreflight = useGoalModePreflight({
    enabled: isGoalModeOffered,
    locale,
    copy: engineGoalModeCopy,
    scopeKey: composerDraftScopeKey,
  })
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
      promptFeatures,
      goalMode,
      planMode,
    }: {
      input: string
      promptFeatures: ChatPromptFeatureId[]
      goalMode: boolean
      planMode: boolean
    }): Promise<{
      promptFeatures: ChatPromptFeatureId[]
      goalMode: boolean
      planMode: boolean
    }> => {
      // 模式来自用户选择。任务正文中的领域词（如“计划任务”）不改变执行方式。
      const resolvedGoalMode = await goalModePreflight.resolveGoalModeBeforeSend({
        input,
        goalMode,
      })

      return {
        promptFeatures,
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
      if (!engineSession.active && !(await requestSignIn())) return false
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
        runProfile: draft.runProfile,
        thinkingDepth: draft.thinkingDepth,
        promptFeatures: resolveScopedPromptFeatures(draft.promptFeatures),
        goalMode: true,
        planMode: draft.planMode,
        // 目标续跑也是引擎会话的一轮：漏带覆盖项就等于这一轮悄悄回落到引擎缺省模型与推理档。
        engineOverrides: resolveEngineTurnOverrides(true, draft.planMode),
        selectedSkillIds: resolveSelectedSkillIds(draft.selectedSkillIds),
        agentSurfaceId: toNullable(agentSurfaceId),
        surfaceContextBlock,
        developerContext,
      })
    } finally {
      clearPendingPreflightDecision()
    }
  })

  const handlePromptFeaturesEnabled = useMemoizedFn(
    async (promptFeatures: ChatPromptFeatureId[]): Promise<void> => {
      composerDraft.enablePromptFeatures(
        filterDesktopPromptFeaturesForScope(promptFeatures, activeWorkspaceSpace)
      )
    }
  )
  usePromptFeaturesEnabledBridge({
    onPromptFeaturesEnabled: handlePromptFeaturesEnabled,
    sessionId: currentSession.id,
  })

  const submitQueuedComposerDraft = useMemoizedFn((item: QueuedComposerDraft): Promise<boolean> =>
    submitAuthenticatedComposerDraft({
      input: item.value,
      files: item.files,
      browserElementSelections: item.browserElementSelections,
      isGuidance: false,
      runProfile: item.runProfile,
      thinkingDepth: item.thinkingDepth,
      promptFeatures: resolveScopedPromptFeatures(item.promptFeatures),
      goalMode: item.goalMode,
      planMode: item.planMode,
      // 模型 / 推理档 / 闭集档是会话级设置，取**当前**生效选择（队列条目不复制它们）；
      // 目标模式随条目走。
      engineOverrides: resolveEngineTurnOverrides(item.goalMode, item.planMode),
      selectedSkillIds: item.selectedSkillIds,
      virtualPasteReferences: item.virtualPasteReferences,
      agentSurfaceId: item.agentSurfaceId,
      surfaceContextBlock: item.surfaceContextBlock,
      developerContext: item.developerContext,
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
    const isGuidance = canQueueComposerDraft && !engineSession.active
    void submitWidgetPrompt({
      draft: {
        value: prompt,
        files: [],
        browserElementSelections: [],
        virtualPasteReferences: [],
        runProfile: draft.runProfile,
        thinkingDepth: draft.thinkingDepth,
        promptFeatures: resolveScopedPromptFeatures(draft.promptFeatures),
        goalMode: draft.goalMode,
        planMode: draft.planMode,
        selectedSkillIds: resolveSelectedSkillIds(draft.selectedSkillIds),
        agentSurfaceId: toNullable(agentSurfaceId),
        surfaceContextBlock: toNullable(surfaceContextBlock),
        developerContext: toNullable(developerContext),
      },
      delivery:
        isAwaitingInteraction || runtime.status === 'stopping'
          ? 'paused'
          : canQueueComposerDraft && engineSession.active
            ? 'after-current'
            : 'current',
      queue: queuedComposerDrafts,
      submit: (item) =>
        submitAuthenticatedComposerDraft({
          ...item,
          input: item.value,
          isGuidance,
          engineOverrides: resolveEngineTurnOverrides(item.goalMode, item.planMode),
        }),
    })
  })

  const submitHandoffSeedPrompt = useMemoizedFn((prompt: string): Promise<boolean> =>
    submitAuthenticatedComposerDraft({
      input: prompt,
      files: [],
      browserElementSelections: [],
      isGuidance: false,
      runProfile: draft.runProfile,
      thinkingDepth: draft.thinkingDepth,
      promptFeatures: resolveScopedPromptFeatures(draft.promptFeatures),
      goalMode: draft.goalMode,
      planMode: draft.planMode,
      engineOverrides: resolveEngineTurnOverrides(draft.goalMode, draft.planMode),
      selectedSkillIds: resolveSelectedSkillIds(draft.selectedSkillIds),
      virtualPasteReferences: [],
      agentSurfaceId,
      surfaceContextBlock,
      developerContext,
    })
  )

  useSessionHandoffAutorun({
    sessionId: currentSession.id,
    hasMessages: currentSession.messages.length > 0,
    canAutorun: !hasActiveRun && !isAwaitingInteraction && !hasDeferredQueuedMessages,
    submitPrompt: submitHandoffSeedPrompt,
    prefillPrompt: composerDraft.replaceWithPrompt,
  })

  const { guideQueuedComposerDraft, handleSend, returnQueuedComposerDraftToInput } =
    useChatPageComposerDraftInteractions({
      draft,
      canQueueComposerDraft,
      canGuideCurrentTask: canQueueComposerDraft && !engineSession.active,
      composerDraftLatest,
      surfaceContextBlock,
      developerContext,
      agentSurfaceId,
      queuedComposerDrafts,
      resolvePromptFeatures: resolveScopedPromptFeatures,
      resolveSelectedSkillIds,
      resolveEngineTurnOverrides,
      submitComposerDraft: submitAuthenticatedComposerDraft,
      queuedDraftContextBridge,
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
