import { useEffect, useMemo, useState } from 'react'

import type {
  AgentDeveloperContext,
  AgentSurfaceId,
  BrowserElementSelection,
  ChatPromptFeatureId,
  CodingOrchestratorMode,
  RunProfileSelectionId,
} from '@velaros/core/types'

import type { ChatInputQueuedDraft } from '@components/chat/composer/chatInputTypes'
import { useLatest } from '@hooks/generic'
import { clampChatComposerInput } from '@utils/chat/chatComposerLimits'
import type { ChatVirtualPasteReference } from '@utils/chat/chatVirtualPasteReferences'

export interface QueuedComposerDraft extends ChatInputQueuedDraft {
  browserElementSelections: BrowserElementSelection[]
  orchestratorMode: CodingOrchestratorMode
  runProfile: RunProfileSelectionId
  promptFeatures: ChatPromptFeatureId[]
  goalMode: boolean
  selectedSkillIds: string[]
  virtualPasteReferences: ChatVirtualPasteReference[]
  workbenchActionRunId: Nullable<string>
  agentSurfaceId: Nullable<AgentSurfaceId>
  developerContext: Nullable<AgentDeveloperContext>
  createdAt: number
}

interface EnqueueQueuedComposerDraftInput {
  value: string
  files: readonly File[]
  browserElementSelections: readonly BrowserElementSelection[]
  orchestratorMode: CodingOrchestratorMode
  runProfile: RunProfileSelectionId
  promptFeatures: ChatPromptFeatureId[]
  goalMode: boolean
  selectedSkillIds: readonly string[]
  virtualPasteReferences: readonly ChatVirtualPasteReference[]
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

export function getQueuedComposerDraftScopeValue(
  valuesByScope: Readonly<Record<string, string>>,
  scopeId: string
): Nullable<string> {
  const value = valuesByScope[scopeId.trim()]
  return isNonBlankString(value) ? value : null
}

export function setQueuedComposerDraftScopeValue(
  valuesByScope: Readonly<Record<string, string>>,
  scopeId: string,
  value: Nullable<string>
): Record<string, string> {
  const normalizedScopeId = scopeId.trim()
  if (!normalizedScopeId) return { ...valuesByScope }

  const next = { ...valuesByScope }
  const normalizedValue = value?.trim() ?? ''
  if (normalizedValue) {
    next[normalizedScopeId] = normalizedValue
  } else {
    delete next[normalizedScopeId]
  }
  return next
}

export function useQueuedComposerDrafts({
  isRunBlocked,
  sessionId,
  submitDraft,
}: UseQueuedComposerDraftsOptions) {
  const [draftsBySession, setDraftsBySession] = useState<Record<string, QueuedComposerDraft[]>>({})
  const [drainingDraftIdsBySession, setDrainingDraftIdsBySession] = useState<
    Record<string, string>
  >({})
  const [blockedDraftIdsBySession, setBlockedDraftIdsBySession] = useState<Record<string, string>>(
    {}
  )
  const sessionIdRef = useLatest(sessionId)
  const submitDraftLatest = useLatest(submitDraft)
  const drafts = useMemo(
    () => draftsBySession[sessionId] ?? EmptyQueuedComposerDrafts,
    [draftsBySession, sessionId]
  )
  const drainingDraftId = getQueuedComposerDraftScopeValue(drainingDraftIdsBySession, sessionId)
  const blockedDraftId = getQueuedComposerDraftScopeValue(blockedDraftIdsBySession, sessionId)

  function setScopedDrainingDraftId(scopeId: string, value: Nullable<string>): void {
    setDrainingDraftIdsBySession((previous) =>
      setQueuedComposerDraftScopeValue(previous, scopeId, value)
    )
  }

  function setScopedBlockedDraftId(scopeId: string, value: Nullable<string>): void {
    setBlockedDraftIdsBySession((previous) =>
      setQueuedComposerDraftScopeValue(previous, scopeId, value)
    )
  }

  function clearCurrentBlockedDraftIdIf(id: string): void {
    setBlockedDraftIdsBySession((previous) => {
      const current = getQueuedComposerDraftScopeValue(previous, sessionId)
      return setQueuedComposerDraftScopeValue(previous, sessionId, current === id ? null : current)
    })
  }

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
    clearCurrentBlockedDraftIdIf(id)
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
        virtualPasteReferences: [...input.virtualPasteReferences],
        createdAt: Date.now(),
      },
    ])
    setScopedBlockedDraftId(sessionId, null)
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
    setScopedBlockedDraftId(sessionId, null)
  }

  function updateDraft(id: string, value: string): void {
    updateCurrentDrafts((items) =>
      items.map((item) =>
        item.id === id ? { ...item, value: clampChatComposerInput(value).value } : item
      )
    )
    clearCurrentBlockedDraftIdIf(id)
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

    setScopedBlockedDraftId(owningSessionId, null)
    setScopedDrainingDraftId(owningSessionId, draft.id)
    try {
      const sent = await submitDraftLatest.current(draft)

      if (sessionIdRef.current !== owningSessionId) return

      if (sent) {
        removeDraft(draft.id)
      } else {
        setScopedBlockedDraftId(owningSessionId, draft.id)
      }
    } finally {
      setScopedDrainingDraftId(owningSessionId, null)
    }
  }

  useEffect(() => {
    const nextDraft = toNullable(drafts[0])
    const owningSessionId = sessionId

    if (!nextDraft || isRunBlocked || drainingDraftId || blockedDraftId === nextDraft.id) return

    setScopedDrainingDraftId(owningSessionId, nextDraft.id)
    void (async () => {
      try {
        const sent = await submitDraftLatest.current(nextDraft)

        if (sessionIdRef.current !== owningSessionId) return

        if (sent) {
          removeDraft(nextDraft.id)
        } else {
          setScopedBlockedDraftId(owningSessionId, nextDraft.id)
        }
      } finally {
        setScopedDrainingDraftId(owningSessionId, null)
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
