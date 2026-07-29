import type { BrowserElementSelection } from '@velaros-ai/browser/core/contracts'
import { isBlank, isEmpty, toNullable } from '@velaros-ai/core'
import type {
  AgentDeveloperContext,
  AgentSurfaceId,
  ChatPromptFeatureId,
  RunProfileSelectionId,
} from '@velaros-ai/core/types'
import type { ReasoningLevel } from '@velaros-ai/core/types/team'

import type { QueuedComposerDraft } from '@hooks/chat/composer/useQueuedComposerDrafts'
import { useMemoizedFn } from '@hooks/generic'
import type { ChatVirtualPasteReference } from '@utils/chat/chatVirtualPasteReferences'

interface ComposerDraftSlice {
  input: string
  files: readonly File[]
  browserElementSelections: readonly BrowserElementSelection[]
  /** 用户点掉的环境上下文 delta；只在直发路径生效（排队派发时旧 delta 已被 mid-run 消费）。 */
  dismissedTurnContextDeltaIds: readonly string[]
  runProfile: RunProfileSelectionId
  thinkingDepth: ReasoningLevel
  promptFeatures: ChatPromptFeatureId[]
  goalMode: boolean
  selectedSkillIds: readonly string[]
  virtualPasteReferences: readonly ChatVirtualPasteReference[]
}

interface QueuedDraftContextBridge {
  pendingAgentSurfaceId: Nullable<AgentSurfaceId>
  pendingDeveloperContext: Nullable<AgentDeveloperContext>
  setPendingAgentSurfaceId: (id: Nullable<AgentSurfaceId>) => void
  setPendingDeveloperContext: (ctx: Nullable<AgentDeveloperContext>) => void
}

interface QueuedComposerDraftsLike {
  enqueueDraft: (draft: {
    value: string
    files: readonly File[]
    browserElementSelections: readonly BrowserElementSelection[]
    runProfile: RunProfileSelectionId
    thinkingDepth: ReasoningLevel
    promptFeatures: ChatPromptFeatureId[]
    goalMode: boolean
    selectedSkillIds: readonly string[]
    virtualPasteReferences: readonly ChatVirtualPasteReference[]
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
    dismissedTurnContextDeltaIds?: readonly string[]
    isGuidance?: boolean
    runProfile: RunProfileSelectionId
    thinkingDepth: ReasoningLevel
    promptFeatures: ChatPromptFeatureId[]
    goalMode: boolean
    selectedSkillIds: readonly string[]
    virtualPasteReferences: readonly ChatVirtualPasteReference[]
    agentSurfaceId?: LooseOptional<AgentSurfaceId>
    developerContext?: LooseOptional<AgentDeveloperContext>
  }): Promise<boolean>
}

interface UseChatPageComposerDraftInteractionsParams {
  draft: ComposerDraftSlice
  canQueueComposerDraft: boolean
  composerDraftLatest: { current: ComposerDraftMutableLike }
  agentSurfaceId?: LooseOptional<AgentSurfaceId>
  developerContext?: LooseOptional<AgentDeveloperContext>
  queuedComposerDrafts: QueuedComposerDraftsLike
  resolvePromptFeatures: (features: readonly ChatPromptFeatureId[]) => ChatPromptFeatureId[]
  submitComposerDraft: SubmitComposerDraftFn
  queuedDraftContextBridge: QueuedDraftContextBridge
  onPendingPreflightDecision?: (input: string) => void
  onPendingPreflightDecisionSettled?: () => void
}

export function useChatPageComposerDraftInteractions({
  draft,
  canQueueComposerDraft,
  composerDraftLatest,
  agentSurfaceId = null,
  developerContext = null,
  queuedComposerDrafts,
  resolvePromptFeatures,
  submitComposerDraft,
  queuedDraftContextBridge,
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
        isBlank(input) &&
        files.length === 0 &&
        isEmpty(browserElementSelections) &&
        isEmpty(virtualPasteReferences)
      )
        return

      if (canQueueComposerDraft) {
        queuedComposerDrafts.enqueueDraft({
          value: input,
          files: [...files],
          browserElementSelections,
          virtualPasteReferences,
          runProfile: draft.runProfile,
          thinkingDepth: draft.thinkingDepth,
          promptFeatures: resolvePromptFeatures(draft.promptFeatures),
          goalMode: draft.goalMode,
          selectedSkillIds: draft.selectedSkillIds,
          agentSurfaceId:
            queuedDraftContextBridge.pendingAgentSurfaceId ?? toNullable(agentSurfaceId),
          developerContext: queuedDraftContextBridge.pendingDeveloperContext ?? developerContext,
        })
        composerDraftLatest.current.clearMessageDraft()
        queuedDraftContextBridge.setPendingAgentSurfaceId(null)
        queuedDraftContextBridge.setPendingDeveloperContext(null)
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
          dismissedTurnContextDeltaIds: draft.dismissedTurnContextDeltaIds,
          virtualPasteReferences,
          runProfile: draft.runProfile,
          thinkingDepth: draft.thinkingDepth,
          promptFeatures: resolvePromptFeatures(draft.promptFeatures),
          goalMode: draft.goalMode,
          selectedSkillIds: draft.selectedSkillIds,
          agentSurfaceId:
            queuedDraftContextBridge.pendingAgentSurfaceId ?? toNullable(agentSurfaceId),
          developerContext: queuedDraftContextBridge.pendingDeveloperContext ?? developerContext,
        })
      } finally {
        onPendingPreflightDecisionSettled?.()
      }

      if (!sent) return

      queuedDraftContextBridge.setPendingAgentSurfaceId(null)
      queuedDraftContextBridge.setPendingDeveloperContext(null)
    }
  )

  const returnQueuedComposerDraftToInput = useMemoizedFn((id: string): void => {
    const item = queuedComposerDrafts.takeDraftToInput(id)
    if (!item) return

    const resolvedItem = {
      ...item,
      promptFeatures: resolvePromptFeatures(item.promptFeatures),
    }
    composerDraftLatest.current.mergeQueuedDraftToInput(resolvedItem)
    queuedDraftContextBridge.setPendingAgentSurfaceId(item.agentSurfaceId)
    queuedDraftContextBridge.setPendingDeveloperContext(item.developerContext)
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
      runProfile: item.runProfile,
      thinkingDepth: item.thinkingDepth,
      promptFeatures: resolvePromptFeatures(item.promptFeatures),
      goalMode: item.goalMode,
      selectedSkillIds: item.selectedSkillIds,
      agentSurfaceId: item.agentSurfaceId,
      developerContext: item.developerContext,
    })

    if (sent) return

    queuedComposerDrafts.enqueueDraft({
      value: item.value,
      files: item.files,
      browserElementSelections: item.browserElementSelections,
      virtualPasteReferences: item.virtualPasteReferences,
      runProfile: item.runProfile,
      thinkingDepth: item.thinkingDepth,
      promptFeatures: resolvePromptFeatures(item.promptFeatures),
      goalMode: item.goalMode,
      selectedSkillIds: item.selectedSkillIds,
      agentSurfaceId: item.agentSurfaceId,
      developerContext: item.developerContext,
    })
  })

  return { guideQueuedComposerDraft, handleSend, returnQueuedComposerDraftToInput }
}
