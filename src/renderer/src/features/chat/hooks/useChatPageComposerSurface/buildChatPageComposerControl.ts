/**
 * 从接线输出和外壳专用属性纯组装聊天组合器控制对象。
 *
 * 依赖聊天组合器组件和草稿队列提交钩子。
 */
import type { ChatSuggestionItem } from '@velaros/ipc/protocol'

import type { ChatComposerControl } from '@velaros-ai/ui/conversation/composer'
import { optionalWhen } from '@velaros-ai/velaros/core'

import { isFeatureEnabled } from '@/features/features/featureAvailability'
import { resolveFeatureSelection } from '@/features/features/featureSelection.utils'
import type { ChatRuntimeState } from '@/hooks/chat/runtime/models/chatTypes'

import type { UseChatPageComposerDraftQueueSubmissionReturn } from './useChatPageComposerDraftQueueSubmission'

interface BuildChatPageComposerControlArgs {
  followUpSuggestions?: ChatSuggestionItem[]
  selectedFollowUpSuggestionId?: LooseOptional<string>
  onSelectFollowUpSuggestion?: (id: string) => void
  onOpenFile?: (file: File) => void | Promise<void>
  placeholder: string
  readOnly?: boolean
  runtime: ChatRuntimeState
  stopStreaming: () => void
  wiring: Pick<
    UseChatPageComposerDraftQueueSubmissionReturn,
    | 'featureCatalog'
    | 'composerDraft'
    | 'composerOptions'
    | 'handleSend'
    | 'isAwaitingInteraction'
    | 'isPreflightPending'
    | 'isStreaming'
    | 'queuedComposerDrafts'
    | 'guideQueuedComposerDraft'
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
  followUpSuggestions,
  selectedFollowUpSuggestionId,
  onSelectFollowUpSuggestion,
  onOpenFile,
  placeholder,
  readOnly = false,
  runtime,
  stopStreaming,
  wiring,
}: BuildChatPageComposerControlArgs): ChatComposerControl {
  const { draft } = wiring.composerDraft
  const { execution, ...modelControls } = wiring.composerOptions
  const featureCatalog = wiring.featureCatalog
  const enabledFeatures = featureCatalog?.features.filter(isFeatureEnabled) ?? []
  const selectedFeatures = draft.features.flatMap(({ id, generation }) => {
    const feature = enabledFeatures.find((item) => item.id === id)
    return feature ? [{ feature, generation }] : []
  })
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
        // 卡片上的回答与主输入框的引导各有入口；等待交互时仍可补充或改变方向。
        disabled: readOnly || runtime.status === 'stopping' || wiring.isPreflightPending,
        onValueChange: wiring.composerDraft.setInput,
        onSelectionChange: wiring.composerDraft.setSelection,
        virtualPasteReferences: draft.virtualPasteReferences,
        onVirtualPasteReferencesChange: wiring.composerDraft.setVirtualPasteReferences,
        onSend: (draft) => {
          if (!readOnly) return wiring.handleSend(draft)
        },
      },
      attachments: {
        files: draft.files,
        onOpenFile,
        onFilesChange: optionalWhen(
          !readOnly && !wiring.isPreflightPending,
          wiring.composerDraft.setFiles
        ),
      },
      queue: {
        canEnqueue:
          !readOnly && isRunActive && runtime.status !== 'stopping' && !wiring.isPreflightPending,
        answering: wiring.isAwaitingInteraction && runtime.status !== 'stopping',
        errorMessage: wiring.queuedComposerDrafts.errorMessage,
        queuedDrafts: wiring.queuedComposerDrafts.drafts,
        isQueueDraining: wiring.queuedComposerDrafts.isDraining,
        drainingId: wiring.queuedComposerDrafts.drainingId,
        onQueuedDraftMove: wiring.queuedComposerDrafts.moveDraft,
        onQueuedDraftRemove: wiring.queuedComposerDrafts.removeDraft,
        onQueuedDraftUpdate: wiring.queuedComposerDrafts.updateDraft,
        onQueuedDraftGuide: optionalWhen(
          runtime.status !== 'stopping' && !wiring.isPreflightPending,
          wiring.guideQueuedComposerDraft
        ),
        onQueuedDraftEditingChange: wiring.queuedComposerDrafts.setEditingId,
        onQueuedDraftRunNow: wiring.queuedComposerDrafts.runDraftNow,
      },
      execution: {
        ...execution,
        goalMode: draft.goalMode,
        onGoalModeChange: wiring.composerDraft.setGoalMode,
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
        ...(featureCatalog
          ? {
              availableFeatures: [
                ...enabledFeatures.flatMap((feature) =>
                  feature.generation ? [{ feature, generation: feature.generation }] : []
                ),
                // 已选的旧代次沿用同一能力的当前译名，提交时仍使用原代次。
                ...selectedFeatures.filter(
                  ({ feature, generation }) => feature.generation !== generation
                ),
              ].map(({ feature, generation }) => ({
                id: generation,
                label: feature.text.name,
                slashCommand: optionalWhen(
                  feature.builtin && feature.id === '@velaros-ai/skill-plan',
                  'plan'
                ),
                builtIn: feature.builtin,
                description: feature.text.description,
              })),
              selectedFeatureIds: selectedFeatures.map(({ generation }) => generation),
              onSelectedFeatureIdsChange: (ids: string[]) =>
                wiring.composerDraft.setFeatures(
                  resolveFeatureSelection(featureCatalog.features, draft.features, ids)
                ),
            }
          : {}),
        browserElementSelections: draft.browserElementSelections,
        // 语音输入已下线：没有可用的转写，麦克风按钮不显示。
        voiceInput: false,
        onRemoveBrowserElementSelection: wiring.composerDraft.removeBrowserElementSelection,
      },
      streaming: {
        isStreaming: isRunActive,
        canStop: resolveChatPageComposerCanStopRun({ isStreaming: isRunActive, runtime }),
        onStop: stopStreaming,
      },
    },
    ...modelControls,
  }
}
