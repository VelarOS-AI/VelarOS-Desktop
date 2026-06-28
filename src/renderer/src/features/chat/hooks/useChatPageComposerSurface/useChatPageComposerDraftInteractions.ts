import type {
  AgentDeveloperContext,
  AgentSurfaceId,
  BrowserElementSelection,
  ChatPromptFeatureId,
  CodingOrchestratorMode,
  RunProfileSelectionId,
} from '@velaros/core/types'
import type { ReasoningLevel } from '@velaros/core/types/team'

import type { QueuedComposerDraft } from '@hooks/chat/composer/useQueuedComposerDrafts'
import { useMemoizedFn } from '@hooks/generic'
import type { ChatVirtualPasteReference } from '@utils/chat/chatVirtualPasteReferences'

interface ComposerDraftSlice {
  input: string
  files: readonly File[]
  browserElementSelections: readonly BrowserElementSelection[]
  orchestratorMode: CodingOrchestratorMode
  runProfile: RunProfileSelectionId
  thinkingDepth: ReasoningLevel
  promptFeatures: ChatPromptFeatureId[]
  goalMode: boolean
  selectedSkillIds: readonly string[]
  virtualPasteReferences: readonly ChatVirtualPasteReference[]
}

interface WorkbenchBridgeLike {
  pendingActionRunId: Nullable<string>
  pendingAgentSurfaceId: Nullable<AgentSurfaceId>
  pendingDeveloperContext: Nullable<AgentDeveloperContext>
  setPendingActionRunId: (id: Nullable<string>) => void
  setPendingAgentSurfaceId: (id: Nullable<AgentSurfaceId>) => void
  setPendingDeveloperContext: (ctx: Nullable<AgentDeveloperContext>) => void
}

interface QueuedComposerDraftsLike {
  enqueueDraft: (draft: {
    value: string
    files: readonly File[]
    browserElementSelections: readonly BrowserElementSelection[]
    orchestratorMode: CodingOrchestratorMode
    runProfile: RunProfileSelectionId
    thinkingDepth: ReasoningLevel
    promptFeatures: ChatPromptFeatureId[]
    goalMode: boolean
    selectedSkillIds: readonly string[]
    virtualPasteReferences: readonly ChatVirtualPasteReference[]
    workbenchActionRunId: Nullable<string>
    agentSurfaceId: Nullable<AgentSurfaceId>
    developerContext: Nullable<AgentDeveloperContext>
  }) => void
  takeDraftToInput: (id: string) => Nullable<QueuedComposerDraft>
}

interface ComposerDraftMutableLike {
  clearMessageDraft: () => void
  mergeQueuedDraftToInput: (item: QueuedComposerDraft) => void
}

interface SubmitComposerDraftFn {
  (args: {
    input: string
    files: readonly File[]
    browserElementSelections: readonly BrowserElementSelection[]
    isGuidance?: boolean
    orchestratorMode: CodingOrchestratorMode
    runProfile: RunProfileSelectionId
    thinkingDepth: ReasoningLevel
    promptFeatures: ChatPromptFeatureId[]
    goalMode: boolean
    selectedSkillIds: readonly string[]
    virtualPasteReferences: readonly ChatVirtualPasteReference[]
    workbenchActionRunId: Nullable<string>
    agentSurfaceId?: LooseOptional<AgentSurfaceId>
    developerContext?: LooseOptional<AgentDeveloperContext>
  }): Promise<boolean>
}

interface UseChatPageComposerDraftInteractionsParams {
  draft: ComposerDraftSlice
  canQueueComposerDraft: boolean
  canUseOrchestrator: boolean
  composerDraftLatest: { current: ComposerDraftMutableLike }
  agentSurfaceId?: LooseOptional<AgentSurfaceId>
  developerContext?: LooseOptional<AgentDeveloperContext>
  queuedComposerDrafts: QueuedComposerDraftsLike
  resolvePromptFeatures: (features: readonly ChatPromptFeatureId[]) => ChatPromptFeatureId[]
  submitComposerDraft: SubmitComposerDraftFn
  workbenchActionBridge: WorkbenchBridgeLike
  onPendingPreflightDecision?: (input: string) => void
  onPendingPreflightDecisionSettled?: () => void
}

export function useChatPageComposerDraftInteractions({
  draft,
  canQueueComposerDraft,
  canUseOrchestrator,
  composerDraftLatest,
  agentSurfaceId = null,
  developerContext = null,
  queuedComposerDrafts,
  resolvePromptFeatures,
  submitComposerDraft,
  workbenchActionBridge,
  onPendingPreflightDecision,
  onPendingPreflightDecisionSettled,
}: UseChatPageComposerDraftInteractionsParams): {
  guideQueuedComposerDraft: (id: string) => Promise<void>
  handleSend: (nextDraft?: {
    value?: string
    files?: File[]
    virtualPasteReferences?: ChatVirtualPasteReference[]
  }) => Promise<void>
  returnQueuedComposerDraftToInput: (id: string) => void
} {
  const handleSend = useMemoizedFn(
    async (nextDraft?: {
      value?: string
      files?: File[]
      virtualPasteReferences?: ChatVirtualPasteReference[]
    }): Promise<void> => {
      const input = nextDraft?.value ?? draft.input
      const files = nextDraft?.files ?? draft.files
      const virtualPasteReferences =
        nextDraft?.virtualPasteReferences ?? draft.virtualPasteReferences
      const browserElementSelections = draft.browserElementSelections

      if (
        input.isBlank &&
        files.length === 0 &&
        browserElementSelections.isEmpty &&
        virtualPasteReferences.isEmpty
      )
        return

      if (canQueueComposerDraft) {
        queuedComposerDrafts.enqueueDraft({
          value: input,
          files: [...files],
          browserElementSelections,
          virtualPasteReferences,
          orchestratorMode: canUseOrchestrator ? draft.orchestratorMode : 'off',
          runProfile: draft.runProfile,
          thinkingDepth: draft.thinkingDepth,
          promptFeatures: resolvePromptFeatures(draft.promptFeatures),
          goalMode: draft.goalMode,
          selectedSkillIds: draft.selectedSkillIds,
          workbenchActionRunId: workbenchActionBridge.pendingActionRunId,
          agentSurfaceId: workbenchActionBridge.pendingAgentSurfaceId ?? toNullable(agentSurfaceId),
          developerContext: workbenchActionBridge.pendingDeveloperContext ?? developerContext,
        })
        composerDraftLatest.current.clearMessageDraft()
        workbenchActionBridge.setPendingActionRunId(null)
        workbenchActionBridge.setPendingAgentSurfaceId(null)
        workbenchActionBridge.setPendingDeveloperContext(null)
        return
      }

      composerDraftLatest.current.clearMessageDraft()

      onPendingPreflightDecision?.(input)
      let sent = false
      try {
        sent = await submitComposerDraft({
          input,
          files,
          browserElementSelections,
          virtualPasteReferences,
          orchestratorMode: canUseOrchestrator ? draft.orchestratorMode : 'off',
          runProfile: draft.runProfile,
          thinkingDepth: draft.thinkingDepth,
          promptFeatures: resolvePromptFeatures(draft.promptFeatures),
          goalMode: draft.goalMode,
          selectedSkillIds: draft.selectedSkillIds,
          workbenchActionRunId: workbenchActionBridge.pendingActionRunId,
          agentSurfaceId: workbenchActionBridge.pendingAgentSurfaceId ?? toNullable(agentSurfaceId),
          developerContext: workbenchActionBridge.pendingDeveloperContext ?? developerContext,
        })
      } finally {
        onPendingPreflightDecisionSettled?.()
      }

      if (!sent) return

      workbenchActionBridge.setPendingActionRunId(null)
      workbenchActionBridge.setPendingAgentSurfaceId(null)
      workbenchActionBridge.setPendingDeveloperContext(null)
    }
  )

  const returnQueuedComposerDraftToInput = useMemoizedFn((id: string): void => {
    const item = queuedComposerDrafts.takeDraftToInput(id)
    if (!item) return

    const resolvedItem = {
      ...item,
      promptFeatures: resolvePromptFeatures(item.promptFeatures),
    }
    composerDraftLatest.current.mergeQueuedDraftToInput(
      canUseOrchestrator ? resolvedItem : { ...resolvedItem, orchestratorMode: 'off' }
    )
    if (item.workbenchActionRunId) {
      workbenchActionBridge.setPendingActionRunId(item.workbenchActionRunId)
    }
    workbenchActionBridge.setPendingAgentSurfaceId(item.agentSurfaceId)
    workbenchActionBridge.setPendingDeveloperContext(item.developerContext)
  })

  const guideQueuedComposerDraft = useMemoizedFn(async (id: string): Promise<void> => {
    const item = queuedComposerDrafts.takeDraftToInput(id)
    if (!item) return

    const sent = await submitComposerDraft({
      input: item.value,
      files: item.files,
      browserElementSelections: item.browserElementSelections,
      virtualPasteReferences: item.virtualPasteReferences,
      isGuidance: true,
      orchestratorMode: canUseOrchestrator ? item.orchestratorMode : 'off',
      runProfile: item.runProfile,
      thinkingDepth: item.thinkingDepth,
      promptFeatures: resolvePromptFeatures(item.promptFeatures),
      goalMode: item.goalMode,
      selectedSkillIds: item.selectedSkillIds,
      workbenchActionRunId: item.workbenchActionRunId,
      agentSurfaceId: item.agentSurfaceId,
      developerContext: item.developerContext,
    })

    if (sent) return

    queuedComposerDrafts.enqueueDraft({
      value: item.value,
      files: item.files,
      browserElementSelections: item.browserElementSelections,
      virtualPasteReferences: item.virtualPasteReferences,
      orchestratorMode: item.orchestratorMode,
      runProfile: item.runProfile,
      thinkingDepth: item.thinkingDepth,
      promptFeatures: resolvePromptFeatures(item.promptFeatures),
      goalMode: item.goalMode,
      selectedSkillIds: item.selectedSkillIds,
      workbenchActionRunId: item.workbenchActionRunId,
      agentSurfaceId: item.agentSurfaceId,
      developerContext: item.developerContext,
    })
  })

  return { guideQueuedComposerDraft, handleSend, returnQueuedComposerDraftToInput }
}
