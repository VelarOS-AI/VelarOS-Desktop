import { useEffect, useMemo, useState } from 'react'

import type {
  AgentDeveloperContext,
  AgentSurfaceId,
  BrowserControlMode,
  BrowserElementSelection,
  ChatPromptFeatureId,
  CodingOrchestratorMode,
  RunProfileSelectionId,
} from '@velaros/core/types'
import type { ChatInputQueuedDraft } from '@components/chat/composer/chatInputTypes'
import { useLatest } from '@hooks/generic'
import { clampChatComposerInput } from '@utils/chat/chatComposerLimits'

export interface QueuedComposerDraft extends ChatInputQueuedDraft {
  browserControlMode: BrowserControlMode
  browserElementSelections: BrowserElementSelection[]
  orchestratorMode: CodingOrchestratorMode
  promptFeatures: ChatPromptFeatureId[]
  runProfile: RunProfileSelectionId
  goalMode: boolean
  pureChatMode: boolean
  webSearchEnabled: boolean
  workspaceSandboxEnabled: boolean
  selectedSkillIds: string[]
  workbenchActionRunId: Nullable<string>
  agentSurfaceId: Nullable<AgentSurfaceId>
  developerContext: Nullable<AgentDeveloperContext>
  createdAt: number
}

interface EnqueueQueuedComposerDraftInput {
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
}

interface UseQueuedComposerDraftsOptions {
  isRunBlocked: boolean
  sessionId: string
  submitDraft: (draft: QueuedComposerDraft) => Promise<boolean>
}

const EmptyQueuedComposerDrafts: QueuedComposerDraft[] = []

function createQueuedComposerDraftId(): string {
  return crypto.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
}

export function useQueuedComposerDrafts({
  isRunBlocked,
  sessionId,
  submitDraft,
}: UseQueuedComposerDraftsOptions) {
  const [draftsBySession, setDraftsBySession] = useState<Record<string, QueuedComposerDraft[]>>({})
  const [drainingDraftId, setDrainingDraftId] = useState<Nullable<string>>(null)
  const [blockedDraftId, setBlockedDraftId] = useState<Nullable<string>>(null)
  const sessionIdRef = useLatest(sessionId)
  const submitDraftLatest = useLatest(submitDraft)
  const drafts = useMemo(
    () => draftsBySession[sessionId] ?? EmptyQueuedComposerDrafts,
    [draftsBySession, sessionId]
  )

  function updateCurrentDrafts(
    updater: (items: QueuedComposerDraft[]) => QueuedComposerDraft[]
  ): void {
    setDraftsBySession((previous) => {
      const currentItems = previous[sessionId] ?? EmptyQueuedComposerDrafts
      const nextItems = updater(currentItems)
      const nextBySession = { ...previous }

      if (!nextItems.isEmpty) {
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
        ...input,
        value: clampChatComposerInput(input.value).value,
        files: [...input.files],
        browserElementSelections: [...input.browserElementSelections],
        selectedSkillIds: [...input.selectedSkillIds],
        createdAt: Date.now(),
      },
    ])
    setBlockedDraftId(null)
  }

  function moveDraft(id: string, direction: 'up' | 'down'): void {
    updateCurrentDrafts((items) => {
      const index = items.findIndex((item) => item.id === id)
      const targetIndex = direction === 'up' ? index - 1 : index + 1

      if (index < 0 || targetIndex < 0 || targetIndex >= items.length) return items

      const nextItems = [...items]
      const [item] = nextItems.splice(index, 1)
      nextItems.splice(targetIndex, 0, item)
      return nextItems
    })
    setBlockedDraftId(null)
  }

  function updateDraft(id: string, value: string): void {
    updateCurrentDrafts((items) =>
      items.map((item) =>
        item.id === id ? { ...item, value: clampChatComposerInput(value).value } : item
      )
    )
    setBlockedDraftId((blockedId) => (blockedId === id ? null : blockedId))
  }

  function takeDraftToInput(id: string): Nullable<QueuedComposerDraft> {
    const draft = toNullable(drafts.find((item) => item.id === id))
    if (!draft) return null

    removeDraft(id)
    return draft
  }

  async function runDraftNow(id: string): Promise<void> {
    if (isRunBlocked || drainingDraftId) return

    const owningSessionId = sessionId

    const draft = drafts.find((item) => item.id === id)
    if (!draft) return

    setBlockedDraftId(null)
    setDrainingDraftId(draft.id)
    try {
      const sent = await submitDraftLatest.current(draft)

      if (sessionIdRef.current !== owningSessionId) return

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
    const nextDraft = toNullable(drafts[0])
    const owningSessionId = sessionId

    if (!nextDraft || isRunBlocked || drainingDraftId || blockedDraftId === nextDraft.id) return

    setDrainingDraftId(nextDraft.id)
    void (async () => {
      try {
        const sent = await submitDraftLatest.current(nextDraft)

        if (sessionIdRef.current !== owningSessionId) return

        if (sent) {
          removeDraft(nextDraft.id)
        } else {
          setBlockedDraftId(nextDraft.id)
        }
      } finally {
        setDrainingDraftId(null)
      }
    })()
  }, [blockedDraftId, drafts, drainingDraftId, isRunBlocked, sessionId])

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
