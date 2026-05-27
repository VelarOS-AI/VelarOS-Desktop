/**
 * Pure assembly of `ChatComposerControl` from wiring outputs + chrome-only props (placeholder, tests).
 *
 * Depends on: `@components/chat/composer/ChatComposer`, `./useChatPageComposerDraftQueueSubmission`.
 */
import type { ChatPromptFeatureId } from '@shared/types'
import type { ChatComposerControl } from '@components/chat/composer/ChatComposer'
import type { ChatInputManualTestPromptOption } from '@components/chat/composer/chatInputTypes'

import type { UseChatPageComposerDraftQueueSubmissionReturn } from './useChatPageComposerDraftQueueSubmission'

export interface BuildChatPageComposerControlArgs {
  lockedPromptFeatures?: ChatPromptFeatureId[]
  manualTestPrompts?: ChatInputManualTestPromptOption[]
  placeholder: string
  stopStreaming: () => void
  wiring: Pick<
    UseChatPageComposerDraftQueueSubmissionReturn,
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

export function buildChatPageComposerControl({
  lockedPromptFeatures,
  manualTestPrompts,
  placeholder,
  stopStreaming,
  wiring,
}: BuildChatPageComposerControlArgs): ChatComposerControl {
  const {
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
        onFilesChange:
          optionalWhen(!(isAwaitingInput || isPlanModePreflightPending), composerDraft.setFiles),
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
      execution: composerOptions.execution,
      orchestrator: {
        orchestratorMode: draft.orchestratorMode,
        canUseOrchestrator,
        onOrchestratorModeChange: composerDraft.setOrchestratorMode,
      },
      toolSurface: {
        toolSurfaceProfile: draft.toolSurfaceProfile,
        onToolSurfaceProfileChange: composerDraft.setToolSurfaceProfile,
      },
      runProfile: {
        runProfile: draft.runProfile,
        onRunProfileChange: composerDraft.setRunProfile,
      },
      features: {
        browserControlMode: draft.browserControlMode,
        browserElementSelections: draft.browserElementSelections,
        lockedPromptFeatures,
        promptFeatures: draft.promptFeatures,
        availableSkills: composerOptions.availableSkillOptions,
        selectedSkillIds: draft.selectedSkillIds,
        manualTestPrompts,
        onBrowserControlModeChange: composerDraft.setBrowserControlMode,
        onRemoveBrowserElementSelection: composerDraft.removeBrowserElementSelection,
        onPromptFeaturesChange: composerDraft.setPromptFeatures,
        onSelectedSkillIdsChange: composerDraft.setSelectedSkillIds,
      },
      streaming: {
        isStreaming,
        onStop: stopStreaming,
      },
    },
    modelSelector: composerOptions.modelSelector,
  }
}
