import { useMemoizedFn } from '@hooks/generic'
import type { AgentDeveloperContext, ChatPromptFeatureId, CodingOrchestratorMode } from '@shared/types'
import type { QueuedComposerDraft } from '@hooks/chat/composer/useQueuedComposerDrafts'

interface ComposerDraftSlice {
  input: string
  files: readonly File[]
  orchestratorMode: CodingOrchestratorMode
  promptFeatures: ChatPromptFeatureId[]
  selectedSkillIds: readonly string[]
}

interface WorkbenchBridgeLike {
  pendingActionRunId: string | null
  pendingDeveloperContext: AgentDeveloperContext | null
  setPendingActionRunId: (id: string | null) => void
  setPendingDeveloperContext: (ctx: AgentDeveloperContext | null) => void
}

interface QueuedComposerDraftsLike {
  enqueueDraft: (draft: {
    value: string
    files: readonly File[]
    orchestratorMode: CodingOrchestratorMode
    promptFeatures: ChatPromptFeatureId[]
    selectedSkillIds: readonly string[]
    workbenchActionRunId: string | null
    developerContext: AgentDeveloperContext | null
  }) => void
  takeDraftToInput: (id: string) => QueuedComposerDraft | null
}

interface ComposerDraftMutableLike {
  clearMessageDraft: () => void
  mergeQueuedDraftToInput: (item: QueuedComposerDraft) => void
}

interface SubmitComposerDraftFn {
  (args: {
    input: string
    files: readonly File[]
    orchestratorMode: CodingOrchestratorMode
    promptFeatures: ChatPromptFeatureId[]
    selectedSkillIds: readonly string[]
    workbenchActionRunId: string | null
    developerContext?: AgentDeveloperContext | null
  }): Promise<boolean>
}

interface UseChatPageComposerDraftInteractionsParams {
  draft: ComposerDraftSlice
  canQueueComposerDraft: boolean
  canUseOrchestrator: boolean
  composerDraftLatest: { current: ComposerDraftMutableLike }
  queuedComposerDrafts: QueuedComposerDraftsLike
  submitComposerDraft: SubmitComposerDraftFn
  workbenchActionBridge: WorkbenchBridgeLike
}

export function useChatPageComposerDraftInteractions({
  draft,
  canQueueComposerDraft,
  canUseOrchestrator,
  composerDraftLatest,
  queuedComposerDrafts,
  submitComposerDraft,
  workbenchActionBridge,
}: UseChatPageComposerDraftInteractionsParams): {
  handleSend: (nextDraft?: { value?: string; files?: File[] }) => Promise<void>
  returnQueuedComposerDraftToInput: (id: string) => void
} {
  const handleSend = useMemoizedFn(
    async (nextDraft?: { value?: string; files?: File[] }): Promise<void> => {
      const input = nextDraft?.value ?? draft.input
      const files = nextDraft?.files ?? draft.files

      if (input.isBlank && files.length === 0) {
        return
      }

      if (canQueueComposerDraft) {
        queuedComposerDrafts.enqueueDraft({
          value: input,
          files: [...files],
          orchestratorMode: canUseOrchestrator ? draft.orchestratorMode : 'off',
          promptFeatures: draft.promptFeatures,
          selectedSkillIds: draft.selectedSkillIds,
          workbenchActionRunId: workbenchActionBridge.pendingActionRunId,
          developerContext: workbenchActionBridge.pendingDeveloperContext,
        })
        composerDraftLatest.current.clearMessageDraft()
        workbenchActionBridge.setPendingActionRunId(null)
        workbenchActionBridge.setPendingDeveloperContext(null)
        return
      }

      const sent = await submitComposerDraft({
        input,
        files,
        orchestratorMode: canUseOrchestrator ? draft.orchestratorMode : 'off',
        promptFeatures: draft.promptFeatures,
        selectedSkillIds: draft.selectedSkillIds,
        workbenchActionRunId: workbenchActionBridge.pendingActionRunId,
        developerContext: workbenchActionBridge.pendingDeveloperContext,
      })

      if (!sent) {
        return
      }

      composerDraftLatest.current.clearMessageDraft()
      workbenchActionBridge.setPendingActionRunId(null)
      workbenchActionBridge.setPendingDeveloperContext(null)
    }
  )

  const returnQueuedComposerDraftToInput = useMemoizedFn((id: string): void => {
    const item = queuedComposerDrafts.takeDraftToInput(id)
    if (!item) {
      return
    }

    composerDraftLatest.current.mergeQueuedDraftToInput(
      canUseOrchestrator ? item : { ...item, orchestratorMode: 'off' }
    )
    if (item.workbenchActionRunId) {
      workbenchActionBridge.setPendingActionRunId(item.workbenchActionRunId)
    }
    workbenchActionBridge.setPendingDeveloperContext(item.developerContext)
  })

  return { handleSend, returnQueuedComposerDraftToInput }
}
