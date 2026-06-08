/**
 * 从接线输出和外壳专用属性纯组装聊天组合器控制对象。
 *
 * 依赖聊天组合器组件和草稿队列提交钩子。
 */
import type { ChatPromptFeatureId } from '@velaros/core/types'
import type { ChatComposerControl } from '@components/chat/composer/ChatComposer'
import type { ChatInputManualTestPromptOption } from '@components/chat/composer/chatInputTypes'
import type { ChatRuntimeState } from '@hooks/chat/runtime/models/chatTypes'

import type { UseChatPageComposerDraftQueueSubmissionReturn } from './useChatPageComposerDraftQueueSubmission'

/**
 * 组合器「+」菜单各能力的可见性开关。
 *
 * 用于让专用 agent surface（如记忆管理台）只暴露自身需要的控制，其余聊天页能力在「+」菜单隐藏。
 * 每一项关闭后，对应的回调不会写入组合器控制对象，`ChatInput` 据此隐藏菜单条目与活动芯片。
 */
export interface ChatComposerCapabilities {
  attachFiles: boolean
  promptFeatures: boolean
  skills: boolean
  manualTests: boolean
  runProfile: boolean
  goalMode: boolean
  pureChat: boolean
  webSearch: boolean
  workspaceSandbox: boolean
  orchestrator: boolean
  permissions: boolean
  autoMemory: boolean
}

/** 聊天页默认拥有全部组合器能力。 */
export const FullChatComposerCapabilities: ChatComposerCapabilities = {
  attachFiles: true,
  promptFeatures: true,
  skills: true,
  manualTests: true,
  runProfile: true,
  goalMode: true,
  pureChat: true,
  webSearch: true,
  workspaceSandbox: true,
  orchestrator: true,
  permissions: true,
  autoMemory: true,
}

export interface BuildChatPageComposerControlArgs {
  capabilities?: ChatComposerCapabilities
  lockedPromptFeatures?: ChatPromptFeatureId[]
  manualTestPrompts?: ChatInputManualTestPromptOption[]
  placeholder: string
  runtime: ChatRuntimeState
  stopStreaming: () => void
  wiring: Pick<
    UseChatPageComposerDraftQueueSubmissionReturn,
    | 'canUseExperimentalFeatures'
    | 'canUseOrchestrator'
    | 'composerDraft'
    | 'composerOptions'
    | 'handleSend'
    | 'isAwaitingInput'
    | 'isAwaitingInteraction'
    | 'isPlanModePreflightPending'
    | 'isStreaming'
    | 'queuedComposerDrafts'
    | 'guideQueuedComposerDraft'
    | 'returnQueuedComposerDraftToInput'
  >
}

export function resolveChatPageComposerCanStopRun({
  isStreaming,
  runtime,
}: {
  isStreaming: boolean
  runtime: Pick<ChatRuntimeState, 'status' | 'teamPhase'>
}): boolean {
  if (!isStreaming) return false
  if (runtime.status === 'awaiting-confirmation' || runtime.status === 'awaiting-input') return true
  if (runtime.status !== 'running') return false

  return !!runtime.teamPhase && runtime.teamPhase !== 'creating-task'
}

export function buildChatPageComposerControl({
  capabilities = FullChatComposerCapabilities,
  lockedPromptFeatures,
  manualTestPrompts,
  placeholder,
  runtime,
  stopStreaming,
  wiring,
}: BuildChatPageComposerControlArgs): ChatComposerControl {
  const {
    canUseExperimentalFeatures,
    canUseOrchestrator,
    composerDraft,
    composerOptions,
    handleSend,
    isAwaitingInput,
    isAwaitingInteraction,
    isPlanModePreflightPending,
    isStreaming,
    queuedComposerDrafts,
    guideQueuedComposerDraft,
    returnQueuedComposerDraftToInput,
  } = wiring

  const { draft } = composerDraft

  return {
    input: {
      input: {
        value: draft.input,
        selection: draft.selection,
        placeholder,
        disabled: isAwaitingInteraction || isPlanModePreflightPending,
        onValueChange: composerDraft.setInput,
        onSelectionChange: composerDraft.setSelection,
        onSend: handleSend,
      },
      attachments: {
        files: draft.files,
        onFilesChange: optionalWhen(
          capabilities.attachFiles && !(isAwaitingInput || isPlanModePreflightPending),
          composerDraft.setFiles
        ),
      },
      queue: {
        queuedDrafts: queuedComposerDrafts.drafts,
        isQueueDraining: queuedComposerDrafts.isDraining,
        onQueuedDraftMove: queuedComposerDrafts.moveDraft,
        onQueuedDraftRemove: queuedComposerDrafts.removeDraft,
        onQueuedDraftUpdate: queuedComposerDrafts.updateDraft,
        onQueuedDraftGuide: guideQueuedComposerDraft,
        onQueuedDraftReturnToInput: returnQueuedComposerDraftToInput,
        onQueuedDraftRunNow: queuedComposerDrafts.runDraftNow,
      },
      execution: {
        ...composerOptions.execution,
        onAutoMemoryEnabledChange: optionalWhen(
          capabilities.autoMemory,
          composerOptions.execution.onAutoMemoryEnabledChange
        ),
        onPermissionApprovalModeChange: optionalWhen(
          capabilities.permissions,
          composerOptions.execution.onPermissionApprovalModeChange
        ),
        goalMode: draft.goalMode,
        pureChatMode: draft.pureChatMode,
        webSearchEnabled: draft.webSearchEnabled,
        workspaceSandboxEnabled: draft.workspaceSandboxEnabled,
        onGoalModeChange: optionalWhen(capabilities.goalMode, composerDraft.setGoalMode),
        onPureChatModeChange: optionalWhen(capabilities.pureChat, composerDraft.setPureChatMode),
        onWebSearchEnabledChange: optionalWhen(
          capabilities.webSearch,
          composerDraft.setWebSearchEnabled
        ),
        onWorkspaceSandboxEnabledChange: optionalWhen(
          capabilities.workspaceSandbox,
          composerDraft.setWorkspaceSandboxEnabled
        ),
      },
      orchestrator: {
        orchestratorMode: draft.orchestratorMode,
        canUseExperimentalFeatures,
        canUseOrchestrator,
        onOrchestratorModeChange: optionalWhen(
          capabilities.orchestrator,
          composerDraft.setOrchestratorMode
        ),
      },
      runProfile: optionalWhen(capabilities.runProfile, {
        runProfile: draft.runProfile,
        onRunProfileChange: composerDraft.setRunProfile,
      }),
      features: {
        browserControlMode: draft.browserControlMode,
        browserElementSelections: draft.browserElementSelections,
        lockedPromptFeatures,
        promptFeatures: draft.promptFeatures,
        availableSkills: composerOptions.availableSkillOptions,
        selectedSkillIds: draft.selectedSkillIds,
        manualTestPrompts: optionalWhen(capabilities.manualTests, manualTestPrompts),
        onBrowserControlModeChange: optionalWhen(
          capabilities.promptFeatures,
          composerDraft.setBrowserControlMode
        ),
        onRemoveBrowserElementSelection: composerDraft.removeBrowserElementSelection,
        onPromptFeaturesChange: optionalWhen(
          capabilities.promptFeatures,
          composerDraft.setPromptFeatures
        ),
        onSelectedSkillIdsChange: optionalWhen(
          capabilities.skills,
          composerDraft.setSelectedSkillIds
        ),
      },
      streaming: {
        isStreaming,
        canStop: resolveChatPageComposerCanStopRun({ isStreaming, runtime }),
        onStop: stopStreaming,
      },
    },
    modelSelector: composerOptions.modelSelector,
  }
}
