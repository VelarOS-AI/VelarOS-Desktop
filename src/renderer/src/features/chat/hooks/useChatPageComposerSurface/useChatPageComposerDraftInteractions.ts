import type {
  AgentDeveloperContext,
  AgentSurfaceId,
  ChatPromptFeatureId,
  RunProfileSelectionId,
} from '@velaros-ai/agent/protocol'
import type { ReasoningLevel } from '@velaros-ai/agent/protocol'
import type { BrowserElementSelection } from '@velaros-ai/browser/core/contracts'
import { isBlank, isEmpty, toNullable } from '@velaros-ai/core'

import type { AgentEngineTurnOverrides } from '@velaros/ipc'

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
  planMode: boolean
  selectedSkillIds: readonly string[]
  virtualPasteReferences: readonly ChatVirtualPasteReference[]
}

interface QueuedDraftContextBridge {
  pendingAgentSurfaceId: Nullable<AgentSurfaceId>
  pendingSurfaceContextBlock: Nullable<string>
  pendingDeveloperContext: Nullable<AgentDeveloperContext>
  setPendingAgentSurfaceId: (id: Nullable<AgentSurfaceId>) => void
  setPendingSurfaceContextBlock: (value: Nullable<string>) => void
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
    planMode: boolean
    selectedSkillIds: readonly string[]
    virtualPasteReferences: readonly ChatVirtualPasteReference[]
    agentSurfaceId: Nullable<AgentSurfaceId>
    surfaceContextBlock: Nullable<string>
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
    planMode: boolean
    engineOverrides?: AgentEngineTurnOverrides
    selectedSkillIds: readonly string[]
    virtualPasteReferences: readonly ChatVirtualPasteReference[]
    agentSurfaceId?: LooseOptional<AgentSurfaceId>
    surfaceContextBlock?: LooseOptional<string>
    developerContext?: LooseOptional<AgentDeveloperContext>
  }): Promise<boolean>
}

interface UseChatPageComposerDraftInteractionsParams {
  draft: ComposerDraftSlice
  canQueueComposerDraft: boolean
  composerDraftLatest: { current: ComposerDraftMutableLike }
  agentSurfaceId?: LooseOptional<AgentSurfaceId>
  surfaceContextBlock?: LooseOptional<string>
  developerContext?: LooseOptional<AgentDeveloperContext>
  queuedComposerDrafts: QueuedComposerDraftsLike
  resolvePromptFeatures: (features: readonly ChatPromptFeatureId[]) => ChatPromptFeatureId[]
  resolveSelectedSkillIds: (skillIds: readonly string[]) => string[]
  /**
   * 本轮引擎覆盖项。**由装配层按引擎目录钳制后给出**，这里不碰草稿里的原始选择——
   * 交互层不该知道「哪些格是引擎的、取值域是什么」，否则钳制逻辑会在这里长出第二份。
   * 非引擎会话恒回 undefined（payload 整格缺席）。
   */
  resolveEngineTurnOverrides: (
    goalMode: boolean,
    planMode: boolean
  ) => AgentEngineTurnOverrides | undefined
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
  surfaceContextBlock = null,
  developerContext = null,
  queuedComposerDrafts,
  resolvePromptFeatures,
  resolveSelectedSkillIds,
  resolveEngineTurnOverrides,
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
          planMode: draft.planMode,
          selectedSkillIds: resolveSelectedSkillIds(draft.selectedSkillIds),
          agentSurfaceId:
            queuedDraftContextBridge.pendingAgentSurfaceId ?? toNullable(agentSurfaceId),
          surfaceContextBlock:
            queuedDraftContextBridge.pendingSurfaceContextBlock ?? surfaceContextBlock,
          developerContext: queuedDraftContextBridge.pendingDeveloperContext ?? developerContext,
        })
        composerDraftLatest.current.clearMessageDraft()
        queuedDraftContextBridge.setPendingAgentSurfaceId(null)
        queuedDraftContextBridge.setPendingSurfaceContextBlock(null)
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
          planMode: draft.planMode,
          // 引擎覆盖项：模型 / 推理档 / 闭集档是**会话级设置**（不随单条消息走），目标模式是
          // 本条消息的档。目标模式还会过一次 preflight，最终生效值在 sendMessage 侧统一覆盖，
          // 因此这里带的是草稿值（见 useChatExecutionSendMessage 的 engineOverrides 装配）。
          engineOverrides: resolveEngineTurnOverrides(draft.goalMode, draft.planMode),
          selectedSkillIds: resolveSelectedSkillIds(draft.selectedSkillIds),
          agentSurfaceId:
            queuedDraftContextBridge.pendingAgentSurfaceId ?? toNullable(agentSurfaceId),
          surfaceContextBlock:
            queuedDraftContextBridge.pendingSurfaceContextBlock ?? surfaceContextBlock,
          developerContext: queuedDraftContextBridge.pendingDeveloperContext ?? developerContext,
        })
      } finally {
        onPendingPreflightDecisionSettled?.()
      }

      if (!sent) return

      queuedDraftContextBridge.setPendingAgentSurfaceId(null)
      queuedDraftContextBridge.setPendingSurfaceContextBlock(null)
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
    queuedDraftContextBridge.setPendingSurfaceContextBlock(item.surfaceContextBlock)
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
      planMode: item.planMode,
      engineOverrides: resolveEngineTurnOverrides(item.goalMode, item.planMode),
      selectedSkillIds: item.selectedSkillIds,
      agentSurfaceId: item.agentSurfaceId,
      surfaceContextBlock: item.surfaceContextBlock,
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
      planMode: item.planMode,
      selectedSkillIds: item.selectedSkillIds,
      agentSurfaceId: item.agentSurfaceId,
      surfaceContextBlock: item.surfaceContextBlock,
      developerContext: item.developerContext,
    })
  })

  return { guideQueuedComposerDraft, handleSend, returnQueuedComposerDraftToInput }
}
