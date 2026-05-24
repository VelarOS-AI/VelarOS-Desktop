/**
 * Draft state, IPC/widget bridges, queued drafts, send interactions, restore-message wiring.
 *
 * Dependency tree:
 *   useChatPageComposerDraftQueueSubmission
 *   ├─ useMonotonicAsyncRequest (+ useChatPageComposerMonotonicSessionSync)
 *   ├─ useChatComposerOptions
 *   ├─ useChatComposerDraftState
 *   ├─ useWorkbenchChatActionBridge
 *   ├─ useWidgetPromptBridge + usePromptFeaturesEnabledBridge
 *   ├─ useChatComposerSubmission
 *   ├─ useQueuedComposerDrafts
 *   ├─ useChatPageComposerDraftInteractions
 *   └─ useChatPageComposerRestoreMessage
 */
import { normalizePromptFeatures } from '@shared/constants/promptFeatures'
import type {
  ChatMessage,
  ChatPromptFeatureId,
  ChatProviderId,
  UserActionCard,
  UserActionCardResult,
} from '@shared/types'
import { usePromptFeaturesEnabledBridge } from '@hooks/chat/bridges/usePromptFeaturesEnabledBridge'
import { useWidgetPromptBridge } from '@hooks/chat/bridges/useWidgetPromptBridge'
import { useChatComposerDraftState } from '@hooks/chat/composer/useChatComposerDraftState'
import { useChatComposerOptions } from '@hooks/chat/composer/useChatComposerOptions'
import { useChatComposerSubmission } from '@hooks/chat/composer/useChatComposerSubmission'
import { usePlanModePreflight } from '@hooks/chat/composer/usePlanModePreflight'
import {
  type QueuedComposerDraft,
  useQueuedComposerDrafts,
} from '@hooks/chat/composer/useQueuedComposerDrafts'
import { useLatest, useMemoizedFn, useMonotonicAsyncRequest } from '@hooks/generic'
import { useWorkbenchChatActionBridge } from '@/features/workbench'

import type { UseChatPageComposerSurfaceParams } from './composerSurfaceParams'
import { useChatPageComposerDraftInteractions } from './useChatPageComposerDraftInteractions'
import { useChatPageComposerMonotonicSessionSync } from './useChatPageComposerMonotonicSessionSync'
import { useChatPageComposerRestoreMessage } from './useChatPageComposerRestoreMessage'

export interface UseChatPageComposerDraftQueueSubmissionReturn {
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
  agentExperienceMode,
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
  setSessionAgentExperienceMode,
  setSessionModelSelection,
  setSessionPermissionApprovalMode,
  setSessionThinkingDepth,
  setSessionToolSurfaceProfile,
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
  const canUseOrchestrator = agentExperienceMode === 'solo'

  const handleComposerModelSelectionChange = useMemoizedFn(
    (provider: ChatProviderId, model: string): void => {
      setSessionModelSelection(provider, model, {
        provider: config.provider,
        model: config.model,
      })
    }
  )

  const composerOptions = useChatComposerOptions({
    agentExperienceMode,
    config,
    isAwaitingInteraction,
    isModelSaving,
    isStreaming,
    onAgentExperienceModeChange: setSessionAgentExperienceMode,
    onModelSelectionChange: handleComposerModelSelectionChange,
    onPermissionApprovalModeChange: setSessionPermissionApprovalMode,
    onThinkingDepthChange: setSessionThinkingDepth,
    providerRuntimeConfigs,
    selectedProvider: currentSession.selectedProvider,
    selectedModel: currentSession.selectedModel,
    skills,
    permissionApprovalMode: currentSession.permissionApprovalMode,
    thinkingDepth: currentSession.thinkingDepth,
  })

  const composerDraft = useChatComposerDraftState({
    canUseOrchestrator,
    defaultRunProfile: currentSession.runProfile,
    defaultToolSurfaceProfile: currentSession.toolSurfaceProfile,
    enabledSkillIds: composerOptions.enabledSkillIds,
    isAwaitingInput,
    sessionId: currentSession.id,
  })
  const composerDraftLatest = useLatest(composerDraft)
  const { draft } = composerDraft
  const resolveLockedPromptFeatures = useMemoizedFn(
    (promptFeatures: readonly ChatPromptFeatureId[]): ChatPromptFeatureId[] =>
      mergeLockedPromptFeatures(promptFeatures, lockedPromptFeatures)
  )

  const setComposerToolSurfaceProfile = useMemoizedFn((profile: typeof draft.toolSurfaceProfile) => {
    setSessionToolSurfaceProfile(profile)
    composerDraft.setToolSurfaceProfile(profile)
  })
  const setComposerRunProfile = useMemoizedFn(
    (profile: typeof draft.runProfile) => {
      setSessionRunProfile(profile)
      composerDraft.setRunProfile(profile)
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

  const { submitComposerDraft, submitAwaitingInput } = useChatComposerSubmission({
    clearPreflightNotice,
    locale,
    onWorkbenchActionDispatched: workbenchActionBridge.markActionRunDispatched,
    resolvePromptFeaturesBeforeSend: planModePreflight.resolvePromptFeaturesBeforeSend,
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
        orchestratorMode: canUseOrchestrator ? item.orchestratorMode : 'off',
        promptFeatures: resolveLockedPromptFeatures(item.promptFeatures),
        runProfile: item.runProfile,
        selectedSkillIds: item.selectedSkillIds,
        toolSurfaceProfile: item.toolSurfaceProfile,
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
      canUseOrchestrator,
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

  return {
    canUseOrchestrator,
    composerDraft: {
      ...composerDraft,
      setToolSurfaceProfile: setComposerToolSurfaceProfile,
      setRunProfile: setComposerRunProfile,
    },
    composerOptions,
    handleSend,
    isAwaitingInput,
    isAwaitingInteraction,
    isStreaming,
    queuedComposerDrafts,
    queuedDrafts,
    guideQueuedComposerDraft,
    isPlanModePreflightPending: planModePreflight.isPlanModePreflightPending,
    planModePreflightCard: planModePreflight.planModePreflightCard,
    restoreMessageToInput,
    resolvePlanModePreflightCard: planModePreflight.resolvePlanModePreflightCard,
    returnQueuedComposerDraftToInput,
    submitAwaitingInput,
  }
}
