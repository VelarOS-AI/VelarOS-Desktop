import type { ReasoningLevel } from '@velaros/ipc/protocol'

import { isBlank, isEmpty } from '@velaros-ai/core'
import type { BrowserElementSelection } from '@velaros-ai/velaros/browser/contracts'
import type { SkillSelection } from '@velaros-ai/velaros/skills/contracts'

import type { EnqueueQueuedComposerDraftInput } from '@/hooks/chat/composer/QueuedComposerDraftStore'
import type { QueuedComposerDraft } from '@/hooks/chat/composer/useQueuedComposerDrafts'
import { useMemoizedFn } from '@/hooks/generic'
import type { ChatVirtualPasteReference } from '@/utils/chat/chatVirtualPasteReferences'

interface ComposerDraftSlice {
  skills?: readonly SkillSelection[]
  input: string
  files: readonly File[]
  browserElementSelections: readonly BrowserElementSelection[]
  thinkingDepth: ReasoningLevel
  goalMode: boolean
  planMode: boolean
  virtualPasteReferences: readonly ChatVirtualPasteReference[]
}

interface QueuedComposerDraftsLike {
  submitDraftById: (
    id: string,
    send: (draft: QueuedComposerDraft) => Promise<boolean>
  ) => Promise<void>
  enqueueDraft: (draft: EnqueueQueuedComposerDraftInput, options?: { paused?: boolean }) => void
  takeDraftToInput: (id: string) => Nullable<QueuedComposerDraft>
}

interface ComposerDraftMutableLike {
  scopeId: string
  draft: ComposerDraftSlice
  clearMessageDraft: () => void
  mergeQueuedDraftToInput: (item: QueuedComposerDraft) => void
  restoreMessageDraftIfEmpty: (item: EnqueueQueuedComposerDraftInput) => boolean
}

interface SubmitComposerDraftFn {
  (args: {
    input: string
    files: readonly File[]
    browserElementSelections: readonly BrowserElementSelection[]
    isGuidance?: boolean
    skills?: readonly SkillSelection[]
    thinkingDepth: ReasoningLevel
    goalMode: boolean
    planMode: boolean
    virtualPasteReferences: readonly ChatVirtualPasteReference[]
  }): Promise<boolean>
}

interface UseChatPageComposerDraftInteractionsParams {
  draft: ComposerDraftSlice
  canQueueComposerDraft: boolean
  canGuideCurrentTask: boolean
  composerDraftLatest: { current: ComposerDraftMutableLike }
  queuedComposerDrafts: QueuedComposerDraftsLike
  submitComposerDraft: SubmitComposerDraftFn
  onPendingPreflightDecision?: (input: string) => void
  onPendingPreflightDecisionSettled?: () => void
}

interface ComposerSendDraft {
  value?: string
  files?: File[]
  virtualPasteReferences?: ChatVirtualPasteReference[]
  delivery?: 'current' | 'after-current'
}

export function createChatPageComposerDraftInteractions({
  draft,
  canQueueComposerDraft,
  canGuideCurrentTask,
  composerDraftLatest,
  queuedComposerDrafts,
  submitComposerDraft,
  onPendingPreflightDecision,
  onPendingPreflightDecisionSettled,
}: UseChatPageComposerDraftInteractionsParams): {
  guideQueuedComposerDraft: (id: string) => Promise<void>
  handleSend: (nextDraft?: ComposerSendDraft) => Promise<void>
  returnQueuedComposerDraftToInput: (id: string) => void
} {
  const handleSend = async (nextDraft?: ComposerSendDraft): Promise<void> => {
    const submittedComposerDraft = composerDraftLatest.current
    const input = nextDraft?.value ?? draft.input
    const files = nextDraft?.files ?? draft.files
    const virtualPasteReferences = nextDraft?.virtualPasteReferences ?? draft.virtualPasteReferences
    const browserElementSelections = draft.browserElementSelections

    if (
      isBlank(input) &&
      files.length === 0 &&
      isEmpty(browserElementSelections) &&
      isEmpty(virtualPasteReferences)
    )
      return

    if (
      canQueueComposerDraft &&
      (!canGuideCurrentTask || nextDraft?.delivery === 'after-current')
    ) {
      queuedComposerDrafts.enqueueDraft({
        value: input,
        files: [...files],
        browserElementSelections,
        virtualPasteReferences,
        thinkingDepth: draft.thinkingDepth,
        skills: draft.skills,
        goalMode: draft.goalMode,
        planMode: draft.planMode,
      })
      composerDraftLatest.current.clearMessageDraft()
      return
    }

    // 点击即交走当前草稿；保留快照，真实准入失败时回到原会话。
    submittedComposerDraft.clearMessageDraft()
    let sent = false
    try {
      onPendingPreflightDecision?.(input)
      sent = await submitComposerDraft({
        input,
        files,
        browserElementSelections,
        isGuidance: canGuideCurrentTask,
        virtualPasteReferences,
        thinkingDepth: draft.thinkingDepth,
        skills: draft.skills,
        goalMode: draft.goalMode,
        planMode: draft.planMode,
      })
    } finally {
      onPendingPreflightDecisionSettled?.()
      if (!sent) {
        const retainedDraft: EnqueueQueuedComposerDraftInput = {
          value: input,
          files,
          browserElementSelections,
          virtualPasteReferences,
          thinkingDepth: draft.thinkingDepth,
          skills: draft.skills,
          goalMode: draft.goalMode,
          planMode: draft.planMode,
        }
        // 后续输入归用户的新草稿；旧提交单独保留，等待用户明确重试。
        if (!submittedComposerDraft.restoreMessageDraftIfEmpty(retainedDraft))
          queuedComposerDrafts.enqueueDraft(retainedDraft, { paused: true })
      }
    }
  }

  const returnQueuedComposerDraftToInput = (id: string): void => {
    const item = queuedComposerDrafts.takeDraftToInput(id)
    if (item) composerDraftLatest.current.mergeQueuedDraftToInput(item)
  }

  const guideQueuedComposerDraft = async (id: string): Promise<void> => {
    if (!canGuideCurrentTask) return
    await queuedComposerDrafts.submitDraftById(id, (item) =>
      submitComposerDraft({
        input: item.value,
        files: item.files,
        browserElementSelections: item.browserElementSelections,
        virtualPasteReferences: item.virtualPasteReferences,
        isGuidance: true,
        thinkingDepth: item.thinkingDepth,
        skills: item.skills,
        goalMode: item.goalMode,
        planMode: item.planMode,
      })
    )
  }

  return { guideQueuedComposerDraft, handleSend, returnQueuedComposerDraftToInput }
}

export function useChatPageComposerDraftInteractions(
  params: UseChatPageComposerDraftInteractionsParams
): ReturnType<typeof createChatPageComposerDraftInteractions> {
  const actions = createChatPageComposerDraftInteractions(params)
  return {
    handleSend: useMemoizedFn(actions.handleSend),
    guideQueuedComposerDraft: useMemoizedFn(actions.guideQueuedComposerDraft),
    returnQueuedComposerDraftToInput: useMemoizedFn(actions.returnQueuedComposerDraftToInput),
  }
}
