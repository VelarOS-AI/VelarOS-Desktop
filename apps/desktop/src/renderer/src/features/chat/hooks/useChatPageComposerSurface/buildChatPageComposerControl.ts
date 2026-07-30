/**
 * 从接线输出和外壳专用属性纯组装聊天组合器控制对象。
 *
 * 依赖聊天组合器组件和草稿队列提交钩子。
 */
import { isPresent, optionalWhen } from '@velaros-ai/core'
import type {
  ChatPromptFeatureId,
  ChatSuggestionItem,
  TurnContextDelta,
} from '@velaros-ai/core/types'
import type { ChatComposerControl } from '@velaros-ai/ui/conversation/composer'
import type {
  ChatInputCommentMentions,
  ChatInputManualTestPromptOption,
  ChatInputSkillDetailHandler,
} from '@velaros-ai/ui/conversation/composer'

import type { ChatRuntimeState } from '@hooks/chat/runtime/models/chatTypes'
import {
  projectPromptFeaturesForConversationUi,
  projectTurnContextDeltasForConversationUi,
} from '@/runtime/conversation/projectProductConversationForUi'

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
  goalMode: boolean
}

/** 聊天页默认拥有全部组合器能力。 */
export const FullChatComposerCapabilities: ChatComposerCapabilities = {
  attachFiles: true,
  promptFeatures: true,
  skills: true,
  manualTests: true,
  goalMode: true,
}

export interface BuildChatPageComposerControlArgs {
  capabilities?: ChatComposerCapabilities
  lockedPromptFeatures?: ChatPromptFeatureId[]
  manualTestPrompts?: ChatInputManualTestPromptOption[]
  followUpSuggestions?: ChatSuggestionItem[]
  selectedFollowUpSuggestionId?: LooseOptional<string>
  onSelectFollowUpSuggestion?: (id: string) => void
  onOpenFile?: (file: File) => void | Promise<void>
  onOpenSkillDetail?: ChatInputSkillDetailHandler
  placeholder: string
  runtime: ChatRuntimeState
  stopStreaming: () => void
  /** 环境回合上下文待附加 delta（已减 dismissed）。 */
  turnContextDeltas?: TurnContextDelta[]
  /** 提示特性可用性能力位（装配层从空间描述符 + 插件快照派生；pass-5 起壳件按此分派）。 */
  promptFeatureAvailability?: {
    unavailablePromptFeatures: ChatPromptFeatureId[]
    resourceAvailabilityResolved: boolean
    localWhisperAvailable: boolean
  }
  wiring: Pick<
    UseChatPageComposerDraftQueueSubmissionReturn,
    | 'composerDraft'
    | 'composerModeControls'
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
  return resolveChatPageComposerRunActive({ isStreaming, runtime })
}

function resolveChatPageComposerRunActive({
  isStreaming,
  runtime,
}: {
  isStreaming: boolean
  runtime: Pick<ChatRuntimeState, 'status'>
}): boolean {
  return (
    runtime.status === 'running' ||
    runtime.status === 'awaiting-confirmation' ||
    runtime.status === 'awaiting-input' ||
    (isStreaming && runtime.status === 'idle')
  )
}

export function buildChatPageComposerControl({
  capabilities = FullChatComposerCapabilities,
  lockedPromptFeatures,
  manualTestPrompts,
  followUpSuggestions,
  selectedFollowUpSuggestionId,
  onSelectFollowUpSuggestion,
  onOpenFile,
  onOpenSkillDetail,
  placeholder,
  runtime,
  stopStreaming,
  turnContextDeltas,
  promptFeatureAvailability,
  wiring,
}: BuildChatPageComposerControlArgs): ChatComposerControl {
  const gameSelectionDeltas =
    turnContextDeltas?.filter((delta) => delta.sourceId === 'game.selection') ?? []
  const gameSelectionMentions: ChatInputCommentMentions | undefined =
    gameSelectionDeltas.length > 0
      ? {
          available: gameSelectionDeltas.map((delta) => ({
            id: delta.id,
            label: delta.label,
            body: delta.summaryText,
          })),
          selectedIds: gameSelectionDeltas.map((delta) => delta.id),
          onToggleSelected: (id, selected) => {
            if (!selected) wiring.composerDraft.dismissTurnContextDelta(id)
          },
          onDelete: wiring.composerDraft.dismissTurnContextDelta,
        }
      : undefined
  const { draft } = wiring.composerDraft
  const isRunActive = resolveChatPageComposerRunActive({
    isStreaming: wiring.isStreaming,
    runtime,
  })

  return {
    scopeKey: wiring.composerDraft.scopeKey,
    input: {
      input: {
        value: draft.input,
        selection: draft.selection,
        placeholder,
        suggestion: {
          options: followUpSuggestions,
          selectedId: selectedFollowUpSuggestionId,
          onSelect: onSelectFollowUpSuggestion,
        },
        disabled: wiring.isAwaitingInteraction || wiring.isPlanModePreflightPending,
        onValueChange: wiring.composerDraft.setInput,
        onSelectionChange: wiring.composerDraft.setSelection,
        virtualPasteReferences: draft.virtualPasteReferences,
        onVirtualPasteReferencesChange: wiring.composerDraft.setVirtualPasteReferences,
        onSend: wiring.handleSend,
      },
      attachments: {
        files: draft.files,
        onOpenFile: optionalWhen(capabilities.attachFiles, onOpenFile),
        onFilesChange: optionalWhen(
          capabilities.attachFiles &&
            !(wiring.isAwaitingInput || wiring.isPlanModePreflightPending),
          wiring.composerDraft.setFiles
        ),
      },
      queue: {
        queuedDrafts: wiring.queuedComposerDrafts.drafts,
        isQueueDraining: wiring.queuedComposerDrafts.isDraining,
        onQueuedDraftMove: wiring.queuedComposerDrafts.moveDraft,
        onQueuedDraftRemove: wiring.queuedComposerDrafts.removeDraft,
        onQueuedDraftUpdate: wiring.queuedComposerDrafts.updateDraft,
        onQueuedDraftGuide: wiring.guideQueuedComposerDraft,
        onQueuedDraftReturnToInput: wiring.returnQueuedComposerDraftToInput,
        onQueuedDraftRunNow: wiring.queuedComposerDrafts.runDraftNow,
      },
      execution: {
        ...wiring.composerOptions.execution,
        goalMode: draft.goalMode,
        onGoalModeChange: optionalWhen(capabilities.goalMode, wiring.composerDraft.setGoalMode),
      },
      runProfile: {
        value: draft.runProfile,
        disabled:
          wiring.isStreaming || wiring.isAwaitingInteraction || wiring.isPlanModePreflightPending,
        onChange: wiring.composerDraft.setRunProfile,
      },
      thinkingDepth: {
        value: draft.thinkingDepth,
        disabled:
          wiring.isStreaming || wiring.isAwaitingInteraction || wiring.isPlanModePreflightPending,
        onChange: wiring.composerDraft.setThinkingDepth,
      },
      thinkingVisibility: {
        value: draft.showThinkingProcess,
        // 这是纯展示开关，运行中也允许即时隐藏/恢复，不参与执行状态。
        onChange: wiring.composerDraft.setShowThinkingProcess,
      },
      pureChat: optionalWhen(isPresent(wiring.composerModeControls.setPureChatMode), {
        value: wiring.composerModeControls.pureChatMode,
        disabled:
          wiring.isStreaming || wiring.isAwaitingInteraction || wiring.isPlanModePreflightPending,
        onChange: wiring.composerModeControls.setPureChatMode!,
      }),
      features: {
        browserElementSelections: draft.browserElementSelections,
        unavailablePromptFeatures: promptFeatureAvailability
          ? projectPromptFeaturesForConversationUi(
              promptFeatureAvailability.unavailablePromptFeatures
            )
          : undefined,
        resourceAvailabilityResolved: promptFeatureAvailability?.resourceAvailabilityResolved,
        localWhisperAvailable: promptFeatureAvailability?.localWhisperAvailable,
        turnContextDeltas: turnContextDeltas
          ? projectTurnContextDeltasForConversationUi(
              turnContextDeltas.filter((delta) => delta.sourceId !== 'game.selection')
            )
          : undefined,
        commentMentions: gameSelectionMentions,
        onDismissTurnContextDelta: wiring.composerDraft.dismissTurnContextDelta,
        lockedPromptFeatures: projectPromptFeaturesForConversationUi(lockedPromptFeatures ?? []),
        promptFeatures: projectPromptFeaturesForConversationUi(draft.promptFeatures),
        availableSkills: wiring.composerOptions.availableSkillOptions,
        selectedSkillIds: draft.selectedSkillIds,
        manualTestPrompts: optionalWhen(capabilities.manualTests, manualTestPrompts),
        onRemoveBrowserElementSelection: wiring.composerDraft.removeBrowserElementSelection,
        onOpenSkillDetail: optionalWhen(capabilities.skills, onOpenSkillDetail),
        onPromptFeaturesChange: optionalWhen(
          capabilities.promptFeatures,
          wiring.composerDraft.setPromptFeatures
        ),
        onSelectedSkillIdsChange: optionalWhen(
          capabilities.skills,
          wiring.composerDraft.setSelectedSkillIds
        ),
      },
      streaming: {
        isStreaming: isRunActive,
        canStop: resolveChatPageComposerCanStopRun({ isStreaming: isRunActive, runtime }),
        onStop: stopStreaming,
      },
    },
    modelSelector: wiring.composerOptions.modelSelector,
  }
}
