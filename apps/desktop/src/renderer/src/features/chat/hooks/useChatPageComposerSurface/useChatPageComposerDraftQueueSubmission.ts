/**
 * 草稿状态、进程通信与组件桥接、草稿队列、发送交互和恢复消息接线。
 * 这里集中组装组合器提交路径的各个子钩子，避免页面表面层直接感知细节。
 */
import { useEffect, useMemo, useState } from 'react'
import { isEmpty, isPresent,optionalWhen, toNullable } from '@velaros-ai/core'
import { normalizePromptFeatures } from '@velaros-ai/core/constants/promptFeatures'
import type {
  AgentDeveloperContext,
  AgentSurfaceId,
  ChatPromptFeatureId,
  UserActionCard,
  UserActionCardResult,
} from '@velaros-ai/core/types'
import type { ChatProviderId } from '@velaros-ai/model/contracts'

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
import type { ChatMessage } from '@hooks/chat/runtime/models/chatTypes'
import { consumePendingDisabledPromptFeatures } from '@hooks/chat/runtime/models/pendingDisabledPromptFeatures'
import { useLatest, useMemoizedFn, useMonotonicAsyncRequest } from '@hooks/generic'
import { filterDesktopPromptFeaturesForScope } from '@/runtime/conversation/desktopPromptFeaturePolicy'

import {
  buildEngineGoalModeCopy,
  buildEngineTurnOverrides,
  type ChatComposerEngineSession,
  resolveEngineComposerSelection,
} from './buildEngineComposerSurface'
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
    developerContext = null,
    setSessionGoalMode,
    setSessionPureChatMode,
    setSessionModelSelection,
    skills,
    validateBeforeSend,
  }: UseChatPageComposerSurfaceParams,
  engineSession: ChatComposerEngineSession
): UseChatPageComposerDraftQueueSubmissionReturn {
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
      filterDesktopPromptFeaturesForScope(
        mergeLockedPromptFeatures(promptFeatures, lockedPromptFeatures),
        activeWorkspaceSpace
      )
  )

  useEffect(() => {
    const currentFeatures = composerDraftLatest.current.draft.promptFeatures
    const scopedFeatures = filterDesktopPromptFeaturesForScope(currentFeatures, activeWorkspaceSpace)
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
  // 刻意**不** memo 成一份「会话级选择」：`goalMode` 现在参与解析（它决定别的格子还生不生效，
  // 见 `inactiveWhen`），而三个发送入口传的 goalMode 各不相同——直发用 draft.goalMode、排队草稿
  // 用它自己那条的、目标续跑恒 true。缓存一份按 draft.goalMode 算的选择再拿给它们用，
  // 就是「界面禁着、请求照发」的新一例。
  const resolveEngineTurnOverrides = useMemoizedFn((goalMode: boolean) =>
    buildEngineTurnOverrides({
      active: engineSession.active,
      selection:
        engineSession.capabilities.status === 'ready'
          ? resolveEngineComposerSelection(
              engineSession.capabilities,
              draft.engineOverrides,
              goalMode
            )
          : null,
      goalMode,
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
  const [pendingAgentSurfaceId, setPendingAgentSurfaceId] =
    useState<Nullable<AgentSurfaceId>>(null)
  const [pendingDeveloperContext, setPendingDeveloperContext] =
    useState<Nullable<AgentDeveloperContext>>(null)
  const queuedDraftContextBridge = {
    pendingAgentSurfaceId,
    pendingDeveloperContext,
    setPendingAgentSurfaceId,
    setPendingDeveloperContext,
  }

  useWidgetPromptBridge({
    clearPreflightNotice,
    isAwaitingInteraction,
    locale,
    onFallbackDraft: composerDraft.replaceWithPrompt,
    sendMessage,
    validateBeforeSend,
  })

  // HTML artifact 自动修复已彻底移除（2026-07 用户裁定）：曾用预览错误事件触发一次
  // 可见的引导对话往返修复,但触发信号是 iframe 的任意 window.onerror/unhandledrejection——
  // 渲染正常的页面照样抛良性运行时错误,导致对话被无意义的「异步修复收尾请求」污染。
  // 现改为:渲染真损坏时只在 artifact 卡片上显示不打扰的重试提示（HtmlArtifactBlock）,由用户决定。

  // 外部引擎会话**不许注入 Velar 的方案模式**（P0）。
  // 引擎侧只搬 engineOverrides，promptFeatures 一律不读（chat/Service.ts），所以注入 'proposal'
  // 对引擎是零操作；可它会把 resolvedGoalMode 强制打成 false，于是**唯一被引擎原生支持的**目标
  // 模式（claude 的 permissionMode:'plan' / codex 的 thread/goal）被一个引擎完全不读的模式静默
  // 顶掉，而输入区开关仍显示开启——用户以为「先出方案不动手」，文件已经被改。
  const planModePreflight = usePlanModePreflight({
    enabled: !engineSession.active,
    locale,
    scopeKey: composerDraftScopeKey,
  })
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
      // 「方案模式压掉目标模式」只在 Velar 执行链成立（两者是同一条 promptFeatures 轴上的互斥
      // 档）。引擎会话里 proposal 是引擎不读的死数据，拿它去关目标模式就是用一个不生效的模式
      // 顶掉一个原生支持的模式——这里显式一票否决，不依赖上面 preflight 关着这一层。
      const proposalMode = !engineSession.active && resolvedPromptFeatures.includes('proposal')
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
        // 目标续跑也是引擎会话的一轮：漏带覆盖项就等于这一轮悄悄回落到引擎缺省模型与推理档。
        engineOverrides: resolveEngineTurnOverrides(true),
        selectedSkillIds: draft.selectedSkillIds,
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
        filterDesktopPromptFeaturesForScope(promptFeatures, activeWorkspaceSpace)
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
    if (isEmpty(pending)) return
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
        // 模型 / 推理档 / 闭集档是会话级设置，取**当前**生效选择（队列条目不复制它们）；
        // 目标模式随条目走。
        engineOverrides: resolveEngineTurnOverrides(item.goalMode),
        selectedSkillIds: item.selectedSkillIds,
        virtualPasteReferences: item.virtualPasteReferences,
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
        engineOverrides: resolveEngineTurnOverrides(draft.goalMode),
        selectedSkillIds: draft.selectedSkillIds,
        virtualPasteReferences: [],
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
      resolveEngineTurnOverrides,
      submitComposerDraft,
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
