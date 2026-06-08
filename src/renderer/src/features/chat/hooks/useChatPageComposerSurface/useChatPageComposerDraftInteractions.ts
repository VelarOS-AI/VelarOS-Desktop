import type {
  AgentDeveloperContext,
  AgentSurfaceId,
  BrowserControlMode,
  BrowserElementSelection,
  ChatPromptFeatureId,
  CodingOrchestratorMode,
  RunProfileSelectionId,
} from '@velaros/core/types'
import type { QueuedComposerDraft } from '@hooks/chat/composer/useQueuedComposerDrafts'
import { useMemoizedFn } from '@hooks/generic'

interface ComposerDraftSlice {
  input: string
  files: readonly File[]
  browserControlMode: BrowserControlMode
  browserElementSelections: readonly BrowserElementSelection[]
  orchestratorMode: CodingOrchestratorMode
  promptFeatures: ChatPromptFeatureId[]
  runProfile: RunProfileSelectionId
  goalMode: boolean
  pureChatMode: boolean
  webSearchEnabled: boolean
  workspaceSandboxEnabled: boolean
  selectedSkillIds: readonly string[]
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
    browserControlMode: BrowserControlMode
    browserElementSelections: readonly BrowserElementSelection[]
    orchestratorMode: CodingOrchestratorMode
    promptFeatures: ChatPromptFeatureId[]
    runProfile: RunProfileSelectionId
    goalMode: boolean
    pureChatMode: boolean
    webSearchEnabled: boolean
    workspaceSandboxEnabled: boolean
    selectedSkillIds: readonly string[]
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
    browserControlMode: BrowserControlMode
    browserElementSelections: readonly BrowserElementSelection[]
    isGuidance?: boolean
    orchestratorMode: CodingOrchestratorMode
    promptFeatures: ChatPromptFeatureId[]
    runProfile: RunProfileSelectionId
    goalMode: boolean
    pureChatMode: boolean
    webSearchEnabled: boolean
    workspaceSandboxEnabled: boolean
    selectedSkillIds: readonly string[]
    workbenchActionRunId: Nullable<string>
    agentSurfaceId?: LooseOptional<AgentSurfaceId>
    developerContext?: LooseOptional<AgentDeveloperContext>
  }): Promise<boolean>
}

interface UseChatPageComposerDraftInteractionsParams {
  draft: ComposerDraftSlice
  canQueueComposerDraft: boolean
  canUseExperimentalFeatures: boolean
  composerDraftLatest: { current: ComposerDraftMutableLike }
  agentSurfaceId?: LooseOptional<AgentSurfaceId>
  developerContext?: LooseOptional<AgentDeveloperContext>
  queuedComposerDrafts: QueuedComposerDraftsLike
  resolvePromptFeatures: (features: readonly ChatPromptFeatureId[]) => ChatPromptFeatureId[]
  submitComposerDraft: SubmitComposerDraftFn
  workbenchActionBridge: WorkbenchBridgeLike
}

export function useChatPageComposerDraftInteractions({
  draft,
  canQueueComposerDraft,
  canUseExperimentalFeatures,
  composerDraftLatest,
  agentSurfaceId = null,
  developerContext = null,
  queuedComposerDrafts,
  resolvePromptFeatures,
  submitComposerDraft,
  workbenchActionBridge,
}: UseChatPageComposerDraftInteractionsParams): {
  guideQueuedComposerDraft: (id: string) => Promise<void>
  handleSend: (nextDraft?: { value?: string; files?: File[] }) => Promise<void>
  returnQueuedComposerDraftToInput: (id: string) => void
} {
  const handleSend = useMemoizedFn(
    async (nextDraft?: { value?: string; files?: File[] }): Promise<void> => {
      const input = nextDraft?.value ?? draft.input
      const files = nextDraft?.files ?? draft.files
      const browserElementSelections = draft.browserElementSelections

      if (input.isBlank && files.length === 0 && browserElementSelections.isEmpty) return

      if (canQueueComposerDraft) {
        queuedComposerDrafts.enqueueDraft({
          value: input,
          files: [...files],
          browserControlMode: draft.browserControlMode,
          browserElementSelections,
          orchestratorMode: canUseExperimentalFeatures ? draft.orchestratorMode : 'off',
          promptFeatures: resolvePromptFeatures(draft.promptFeatures),
          runProfile: draft.runProfile,
          goalMode: draft.goalMode,
          pureChatMode: draft.pureChatMode,
          webSearchEnabled: draft.pureChatMode ? false : draft.webSearchEnabled,
          workspaceSandboxEnabled: canUseExperimentalFeatures ? draft.workspaceSandboxEnabled : false,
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

      const sent = await submitComposerDraft({
        input,
        files,
        browserControlMode: draft.browserControlMode,
        browserElementSelections,
        orchestratorMode: canUseExperimentalFeatures ? draft.orchestratorMode : 'off',
        promptFeatures: resolvePromptFeatures(draft.promptFeatures),
        runProfile: draft.runProfile,
        goalMode: draft.goalMode,
        pureChatMode: draft.pureChatMode,
        webSearchEnabled: draft.pureChatMode ? false : draft.webSearchEnabled,
        workspaceSandboxEnabled: canUseExperimentalFeatures ? draft.workspaceSandboxEnabled : false,
        selectedSkillIds: draft.selectedSkillIds,
        workbenchActionRunId: workbenchActionBridge.pendingActionRunId,
        agentSurfaceId: workbenchActionBridge.pendingAgentSurfaceId ?? toNullable(agentSurfaceId),
        developerContext: workbenchActionBridge.pendingDeveloperContext ?? developerContext,
      })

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
      canUseExperimentalFeatures
        ? resolvedItem
        : { ...resolvedItem, orchestratorMode: 'off', workspaceSandboxEnabled: false }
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
      browserControlMode: item.browserControlMode,
      browserElementSelections: item.browserElementSelections,
      isGuidance: true,
      orchestratorMode: canUseExperimentalFeatures ? item.orchestratorMode : 'off',
      promptFeatures: resolvePromptFeatures(item.promptFeatures),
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

    if (sent) return

    queuedComposerDrafts.enqueueDraft({
      value: item.value,
      files: item.files,
      browserControlMode: item.browserControlMode,
      browserElementSelections: item.browserElementSelections,
      orchestratorMode: item.orchestratorMode,
      promptFeatures: resolvePromptFeatures(item.promptFeatures),
      runProfile: item.runProfile,
      goalMode: item.goalMode,
      pureChatMode: item.pureChatMode,
      webSearchEnabled: item.webSearchEnabled,
      workspaceSandboxEnabled: item.workspaceSandboxEnabled,
      selectedSkillIds: item.selectedSkillIds,
      workbenchActionRunId: item.workbenchActionRunId,
      agentSurfaceId: item.agentSurfaceId,
      developerContext: item.developerContext,
    })
  })

  return { guideQueuedComposerDraft, handleSend, returnQueuedComposerDraftToInput }
}
