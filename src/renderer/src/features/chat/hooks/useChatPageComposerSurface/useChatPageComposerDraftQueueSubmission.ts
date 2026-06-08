/**
 * 草稿状态、进程通信与组件桥接、草稿队列、发送交互和恢复消息接线。
 * 这里集中组装组合器提交路径的各个子钩子，避免页面表面层直接感知细节。
 */
import { normalizePromptFeatures } from '@velaros/core/constants/promptFeatures'
import type {
  ChatMessage,
  ChatPromptFeatureId,
  ChatProviderId,
  UserActionCard,
  UserActionCardResult,
} from '@velaros/core/types'
import { usePromptFeaturesEnabledBridge } from '@hooks/chat/bridges/usePromptFeaturesEnabledBridge'
import { useWidgetPromptBridge } from '@hooks/chat/bridges/useWidgetPromptBridge'
import { useChatComposerDraftState } from '@hooks/chat/composer/useChatComposerDraftState'
import { resolveCanUseExperimentalFeatures } from '@hooks/chat/composer/runProfileComposerDefaults'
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
import { useChatPageComposerCheckpointPromptRestore } from './useChatPageComposerCheckpointPromptRestore'
import { useChatPageComposerDraftInteractions } from './useChatPageComposerDraftInteractions'
import { useChatPageComposerMonotonicSessionSync } from './useChatPageComposerMonotonicSessionSync'
import { useChatPageComposerRestoreMessage } from './useChatPageComposerRestoreMessage'

export interface UseChatPageComposerDraftQueueSubmissionReturn {
  canUseExperimentalFeatures: boolean
  canUseOrchestrator: boolean
  composerDraft: ReturnType<typeof useChatComposerDraftState>
  composerOptions: ReturnType<typeof useChatComposerOptions>
  handleSend: (nextDraft?: { value?: string; files?: File[] }) => Promise<void>
  isAwaitingInput: boolean
  isAwaitingInteraction: boolean
  isStreaming: boolean
  queuedComposerDrafts: ReturnType<typeof useQueuedComposerDrafts>
  queuedDrafts: QueuedComposerDraft[]
  guideQueuedComposerDraft: (id: string) => Promise<void>
  isPlanModePreflightPending: boolean
  planModePreflightCard: Nullable<UserActionCard>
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
  setSessionAutoMemoryEnabled,
  setSessionGoalMode,
  setSessionPureChatMode,
  setSessionWebSearchEnabled,
  setSessionWorkspaceSandboxEnabled,
  setSessionModelSelection,
  setSessionPermissionApprovalMode,
  setSessionRunProfile,
  skills,
  validateBeforeSend,
}: UseChatPageComposerSurfaceParams): UseChatPageComposerDraftQueueSubmissionReturn {
  const { abandonInFlightRequests, completeIfActive, isActive, start } = useMonotonicAsyncRequest()

  useChatPageComposerMonotonicSessionSync(currentSession.id, abandonInFlightRequests)

  const isAwaitingConfirmation = runtime.status === 'awaiting-confirmation'
  const isAwaitingInput = runtime.status === 'awaiting-input'
  const isAwaitingInteraction = isAwaitingConfirmation || isAwaitingInput
  const hasActiveRun = isStreaming || runtime.status === 'running'
  const hasDeferredQueuedMessages = queuedMessages.length > 0
  const canQueueComposerDraft = hasActiveRun && !isAwaitingInteraction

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
    onPermissionApprovalModeChange: setSessionPermissionApprovalMode,
    onAutoMemoryEnabledChange: setSessionAutoMemoryEnabled,
    providerRuntimeConfigs,
    selectedProvider: currentSession.selectedProvider,
    selectedModel: currentSession.selectedModel,
    skills,
    permissionApprovalMode: currentSession.permissionApprovalMode,
    autoMemoryEnabled: currentSession.autoMemoryEnabled,
  })

  const composerDraft = useChatComposerDraftState({
    defaultGoalMode: currentSession.goalMode,
    defaultPureChatMode: currentSession.pureChatMode,
    defaultWebSearchEnabled: currentSession.webSearchEnabled,
    defaultWorkspaceSandboxEnabled: currentSession.workspaceSandboxEnabled,
    defaultRunProfile: currentSession.runProfile,
    enabledSkillIds: composerOptions.enabledSkillIds,
    isAwaitingInput,
    sessionId: currentSession.id,
  })
  const composerDraftLatest = useLatest(composerDraft)
  const { draft } = composerDraft
  const canUseExperimentalFeatures = resolveCanUseExperimentalFeatures(draft.runProfile)
  const canUseOrchestrator = canUseExperimentalFeatures
  const resolveLockedPromptFeatures = useMemoizedFn(
    (promptFeatures: readonly ChatPromptFeatureId[]): ChatPromptFeatureId[] =>
      mergeLockedPromptFeatures(promptFeatures, lockedPromptFeatures)
  )

  const setComposerRunProfile = useMemoizedFn(
    (profile: typeof draft.runProfile) => {
      setSessionRunProfile(profile)
      composerDraft.setRunProfile(profile)
    }
  )
  const setComposerGoalMode = useMemoizedFn(
    (enabled: typeof draft.goalMode) => {
      setSessionGoalMode(enabled)
      composerDraft.setGoalMode(enabled)
    }
  )
  const setComposerPureChatMode = useMemoizedFn(
    (enabled: typeof draft.pureChatMode) => {
      setSessionPureChatMode(enabled)
      composerDraft.setPureChatMode(enabled)
    }
  )
  const setComposerWorkspaceSandboxEnabled = useMemoizedFn(
    (enabled: typeof draft.workspaceSandboxEnabled) => {
      setSessionWorkspaceSandboxEnabled(enabled)
      composerDraft.setWorkspaceSandboxEnabled(enabled)
    }
  )
  const setComposerWebSearchEnabled = useMemoizedFn(
    (enabled: typeof draft.webSearchEnabled) => {
      setSessionWebSearchEnabled(enabled)
      composerDraft.setWebSearchEnabled(enabled)
    }
  )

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

  const planModePreflight = usePlanModePreflight({
    enabled: agentSurfaceId !== 'memory-manager',
    locale,
  })
  const goalModePreflight = useGoalModePreflight({
    enabled: agentSurfaceId !== 'memory-manager',
    locale,
  })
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
  })

  const submitQueuedComposerDraft = useMemoizedFn(
    (item: QueuedComposerDraft): Promise<boolean> =>
      submitComposerDraft({
        input: item.value,
        files: item.files,
        browserControlMode: item.browserControlMode,
        browserElementSelections: item.browserElementSelections,
        isGuidance: true,
        orchestratorMode: canUseExperimentalFeatures ? item.orchestratorMode : 'off',
        promptFeatures: resolveLockedPromptFeatures(item.promptFeatures),
        runProfile: item.runProfile,
        goalMode: item.goalMode,
        pureChatMode: item.pureChatMode,
        webSearchEnabled: item.pureChatMode ? false : item.webSearchEnabled,
        workspaceSandboxEnabled: canUseExperimentalFeatures ? item.workspaceSandboxEnabled : false,
        selectedSkillIds: item.selectedSkillIds,
        workbenchActionRunId: item.workbenchActionRunId,
        agentSurfaceId: item.agentSurfaceId,
        developerContext: item.developerContext,
      })
  )

  const queuedComposerDrafts = useQueuedComposerDrafts({
    isRunBlocked: hasActiveRun || hasDeferredQueuedMessages || isAwaitingInteraction,
    sessionId: currentSession.id,
    submitDraft: submitQueuedComposerDraft,
  })
  const queuedDrafts = queuedComposerDrafts.drafts

  const { guideQueuedComposerDraft, handleSend, returnQueuedComposerDraftToInput } =
    useChatPageComposerDraftInteractions({
      draft,
      canQueueComposerDraft,
      canUseExperimentalFeatures,
      composerDraftLatest,
      developerContext,
      agentSurfaceId,
      queuedComposerDrafts,
      resolvePromptFeatures: resolveLockedPromptFeatures,
      submitComposerDraft,
      workbenchActionBridge,
    })

  const restoreMessageToInput = useChatPageComposerRestoreMessage({
    sessionId: currentSession.id,
    composerDraftLatest,
    monotonic: { start, completeIfActive, isActive },
  })

  useChatPageComposerCheckpointPromptRestore({
    currentSession,
    composerDraftLatest,
  })

  return {
    canUseExperimentalFeatures,
    canUseOrchestrator,
    composerDraft: {
      ...composerDraft,
      setRunProfile: setComposerRunProfile,
      setGoalMode: setComposerGoalMode,
      setPureChatMode: setComposerPureChatMode,
      setWebSearchEnabled: setComposerWebSearchEnabled,
      setWorkspaceSandboxEnabled: setComposerWorkspaceSandboxEnabled,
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
      planModePreflight.isPlanModePreflightPending ||
      goalModePreflight.isGoalModePreflightPending,
    planModePreflightCard:
      goalModePreflight.goalModePreflightCard ?? planModePreflight.planModePreflightCard,
    restoreMessageToInput,
    resolvePlanModePreflightCard: (result) => {
      goalModePreflight.resolveGoalModePreflightCard(result)
      planModePreflight.resolvePlanModePreflightCard(result)
    },
    returnQueuedComposerDraftToInput,
    submitAwaitingInput,
  }
}
