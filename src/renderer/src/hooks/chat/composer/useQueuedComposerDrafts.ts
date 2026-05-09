import { useEffect, useMemo, useState } from 'react'
import type { AgentDeveloperContext, ChatPromptFeatureId } from '@shared/types'
import type { ChatInputQueuedDraft } from '@/components/chat/composer/ChatInput'

export interface QueuedComposerDraft extends ChatInputQueuedDraft {
  promptFeatures: ChatPromptFeatureId[]
  selectedSkillIds: string[]
  workbenchActionRunId: string | null
  developerContext: AgentDeveloperContext | null
  createdAt: number
}

interface EnqueueQueuedComposerDraftInput {
  value: string
  files: File[]
  promptFeatures: ChatPromptFeatureId[]
  selectedSkillIds: string[]
  workbenchActionRunId: string | null
  developerContext: AgentDeveloperContext | null
}

interface UseQueuedComposerDraftsOptions {
  isRunBlocked: boolean
  sessionId: string
  submitDraft: (draft: QueuedComposerDraft) => Promise<boolean>
}

function createQueuedComposerDraftId(): string {
  return typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
}

export function useQueuedComposerDrafts({
  isRunBlocked,
  sessionId,
  submitDraft,
}: UseQueuedComposerDraftsOptions) {
  const [draftsBySession, setDraftsBySession] = useState<Record<string, QueuedComposerDraft[]>>({})
  const [drainingDraftId, setDrainingDraftId] = useState<string | null>(null)
  const [blockedDraftId, setBlockedDraftId] = useState<string | null>(null)
  const drafts = useMemo(
    () => draftsBySession[sessionId] ?? [],
    [draftsBySession, sessionId]
  )

  function updateCurrentDrafts(
    updater: (items: QueuedComposerDraft[]) => QueuedComposerDraft[]
  ): void {
    setDraftsBySession((previous) => {
      const currentItems = previous[sessionId] ?? []
      const nextItems = updater(currentItems)
      const nextBySession = { ...previous }

      if (nextItems.length) {
        nextBySession[sessionId] = nextItems
      } else {
        delete nextBySession[sessionId]
      }

      return nextBySession
    })
  }

  function removeDraft(id: string): void {
    updateCurrentDrafts((items) => items.filter((item) => item.id !== id))
    setBlockedDraftId((blockedId) => (blockedId === id ? null : blockedId))
  }

  function enqueueDraft(input: EnqueueQueuedComposerDraftInput): void {
    updateCurrentDrafts((items) => [
      ...items,
      {
        id: createQueuedComposerDraftId(),
        value: input.value,
        files: input.files,
        promptFeatures: input.promptFeatures,
        selectedSkillIds: input.selectedSkillIds,
        workbenchActionRunId: input.workbenchActionRunId,
        developerContext: input.developerContext,
        createdAt: Date.now(),
      },
    ])
    setBlockedDraftId(null)
  }

  function moveDraft(id: string, direction: 'up' | 'down'): void {
    updateCurrentDrafts((items) => {
      const index = items.findIndex((item) => item.id === id)
      const targetIndex = direction === 'up' ? index - 1 : index + 1

      if (index < 0 || targetIndex < 0 || targetIndex >= items.length) {
        return items
      }

      const nextItems = [...items]
      const [item] = nextItems.splice(index, 1)
      nextItems.splice(targetIndex, 0, item)
      return nextItems
    })
    setBlockedDraftId(null)
  }

  function updateDraft(id: string, value: string): void {
    updateCurrentDrafts((items) =>
      items.map((item) => (item.id === id ? { ...item, value } : item))
    )
    setBlockedDraftId((blockedId) => (blockedId === id ? null : blockedId))
  }

  function takeDraftToInput(id: string): QueuedComposerDraft | null {
    const draft = drafts.find((item) => item.id === id) ?? null
    if (!draft) {
      return null
    }

    removeDraft(id)
    return draft
  }

  async function runDraftNow(id: string): Promise<void> {
    if (isRunBlocked || drainingDraftId) {
      return
    }

    const draft = drafts.find((item) => item.id === id)
    if (!draft) {
      return
    }

    setBlockedDraftId(null)
    setDrainingDraftId(draft.id)
    try {
      const sent = await submitDraft(draft)

      if (sent) {
        removeDraft(draft.id)
      } else {
        setBlockedDraftId(draft.id)
      }
    } finally {
      setDrainingDraftId(null)
    }
  }

  useEffect(() => {
    const nextDraft = drafts[0] ?? null

    if (
      !nextDraft ||
      isRunBlocked ||
      drainingDraftId ||
      blockedDraftId === nextDraft.id
    ) {
      return
    }

    setDrainingDraftId(nextDraft.id)
    void (async () => {
      try {
        const sent = await submitDraft(nextDraft)

        if (sent) {
          removeDraft(nextDraft.id)
        } else {
          setBlockedDraftId(nextDraft.id)
        }
      } finally {
        setDrainingDraftId(null)
      }
    })()
  }, [blockedDraftId, drafts, drainingDraftId, isRunBlocked, submitDraft])

  return {
    drafts,
    enqueueDraft,
    isDraining: !!drainingDraftId,
    moveDraft,
    removeDraft,
    runDraftNow,
    takeDraftToInput,
    updateDraft,
  }
}
