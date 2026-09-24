/**
 * 从接线输出和外壳专用属性纯组装聊天组合器控制对象。
 *
 * 依赖聊天组合器组件和草稿队列提交钩子。
 */
import type { ChatPromptFeatureId, ChatSuggestionItem } from '@velaros/ipc/protocol'
import { optionalWhen } from '@velaros-ai/core'
import type { ChatComposerControl } from '@velaros-ai/ui/conversation/composer'
import type { ChatInputManualTestPromptOption } from '@velaros-ai/ui/conversation/composer'

import type { ChatRuntimeState } from '@hooks/chat/runtime/models/chatTypes'
import { projectPromptFeaturesForConversationUi } from '@/runtime/conversation/projectProductConversationForUi'

import type { UseChatPageComposerDraftQueueSubmissionReturn } from './useChatPageComposerDraftQueueSubmission'

interface BuildChatPageComposerControlArgs {
  lockedPromptFeatures?: ChatPromptFeatureId[]
  manualTestPrompts?: ChatInputManualTestPromptOption[]
  followUpSuggestions?: ChatSuggestionItem[]
  selectedFollowUpSuggestionId?: LooseOptional<string>
  onSelectFollowUpSuggestion?: (id: string) => void
  onOpenFile?: (file: File) => void | Promise<void>
  placeholder: string
  runtime: ChatRuntimeState
  stopStreaming: () => void
  /** 提示特性可用性能力位（装配层从空间描述符 + 插件快照派生；pass-5 起壳件按此分派）。 */
  promptFeatureAvailability?: {
    unavailablePromptFeatures: ChatPromptFeatureId[]
  }
  wiring: Pick<
    UseChatPageComposerDraftQueueSubmissionReturn,
    | 'composerDraft'
    | 'composerOptions'
    | 'handleSend'
    | 'isAwaitingInput'
    | 'isAwaitingInteraction'
    | 'isPreflightPending'
    | 'isStreaming'
    | 'queuedComposerDrafts'
    | 'guideQueuedComposerDraft'
    | 'returnQueuedComposerDraftToInput'
  >
}

function resolveChatPageComposerCanStopRun({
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
  lockedPromptFeatures,
  manualTestPrompts,
  followUpSuggestions,
  selectedFollowUpSuggestionId,
  onSelectFollowUpSuggestion,
  onOpenFile,
  placeholder,
  runtime,
  stopStreaming,
  promptFeatureAvailability,
  wiring,
}: BuildChatPageComposerControlArgs): ChatComposerControl {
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
        disabled:
          runtime.status === 'stopping' ||
          wiring.isAwaitingInteraction ||
          wiring.isPreflightPending,
        onValueChange: wiring.composerDraft.setInput,
        onSelectionChange: wiring.composerDraft.setSelection,
        virtualPasteReferences: draft.virtualPasteReferences,
        onVirtualPasteReferencesChange: wiring.composerDraft.setVirtualPasteReferences,
        onSend: wiring.handleSend,
      },
      attachments: {
        files: draft.files,
        onOpenFile,
        onFilesChange: optionalWhen(
          !(wiring.isAwaitingInput || wiring.isPreflightPending),
          wiring.composerDraft.setFiles
        ),
      },
      queue: {
        canEnqueue:
          isRunActive &&
          runtime.status !== 'stopping' &&
          !wiring.isAwaitingInteraction &&
          !wiring.isPreflightPending,
        canGuideCurrentTask: true,
        isPaused: wiring.queuedComposerDrafts.isPaused,
        errorMessage: wiring.queuedComposerDrafts.errorMessage,
        onResume: wiring.queuedComposerDrafts.resume,
        queuedDrafts: wiring.queuedComposerDrafts.drafts,
        isQueueDraining: wiring.queuedComposerDrafts.isDraining,
        drainingId: wiring.queuedComposerDrafts.drainingId,
        onQueuedDraftMove: wiring.queuedComposerDrafts.moveDraft,
        onQueuedDraftRemove: wiring.queuedComposerDrafts.removeDraft,
        onQueuedDraftUpdate: wiring.queuedComposerDrafts.updateDraft,
        onQueuedDraftGuide: optionalWhen(
          runtime.status !== 'stopping' &&
            !wiring.isAwaitingInteraction &&
            !wiring.isPreflightPending,
          wiring.guideQueuedComposerDraft
        ),
        onQueuedDraftReturnToInput: wiring.returnQueuedComposerDraftToInput,
        onQueuedDraftRunNow: wiring.queuedComposerDrafts.runDraftNow,
      },
      execution: {
        ...wiring.composerOptions.execution,
        goalMode: draft.goalMode,
        onGoalModeChange: wiring.composerDraft.setGoalMode,
        // 计划模式与目标模式同轴：2026-08-06 拆轴前它经 `promptFeatures` 数组进出，
        // 于是输入区得同时读「能力数组」和「执行控件」才知道当前模式，两条链的启用条件也不同
        // （`canTogglePlanFeature` 曾挂在 `onPromptFeaturesChange` 上）。
        planMode: draft.planMode,
        onPlanModeChange: wiring.composerDraft.setPlanMode,
      },
      runProfile: {
        value: draft.runProfile,
        disabled: wiring.isStreaming || wiring.isAwaitingInteraction || wiring.isPreflightPending,
        onChange: wiring.composerDraft.setRunProfile,
      },
      thinkingDepth: {
        value: draft.thinkingDepth,
        disabled: wiring.isStreaming || wiring.isAwaitingInteraction || wiring.isPreflightPending,
        onChange: wiring.composerDraft.setThinkingDepth,
      },
      thinkingVisibility: {
        value: draft.showThinkingProcess,
        // 这是纯展示开关，运行中也允许即时隐藏/恢复，不参与执行状态。
        onChange: wiring.composerDraft.setShowThinkingProcess,
      },
      features: {
        browserElementSelections: draft.browserElementSelections,
        unavailablePromptFeatures: promptFeatureAvailability
          ? projectPromptFeaturesForConversationUi(
              promptFeatureAvailability.unavailablePromptFeatures
            )
          : undefined,
        // 语音输入已下线：没有可用的转写，麦克风按钮不显示。
        voiceInput: false,
        lockedPromptFeatures: projectPromptFeaturesForConversationUi(lockedPromptFeatures ?? []),
        promptFeatures: projectPromptFeaturesForConversationUi(draft.promptFeatures),
        manualTestPrompts,
        onRemoveBrowserElementSelection: wiring.composerDraft.removeBrowserElementSelection,
        onPromptFeaturesChange: wiring.composerDraft.setPromptFeatures,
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
