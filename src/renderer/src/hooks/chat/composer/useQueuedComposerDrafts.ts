import { useEffect, useMemo, useState } from 'react'

import type {
  AgentDeveloperContext,
  AgentSurfaceId,
  BrowserElementSelection,
  ChatPromptFeatureId,
  CodingOrchestratorMode,
  RunProfileSelectionId,
} from '@velaros/core/types'
import type { ReasoningLevel } from '@velaros/core/types/team'

import type { ChatInputQueuedDraft } from '@components/chat/composer/chatInputTypes'
import { useLatest } from '@hooks/generic'
import { clampChatComposerInput } from '@utils/chat/chatComposerLimits'
import type { ChatVirtualPasteReference } from '@utils/chat/chatVirtualPasteReferences'

export interface QueuedComposerDraft extends ChatInputQueuedDraft {
  browserElementSelections: BrowserElementSelection[]
  orchestratorMode: CodingOrchestratorMode
  runProfile: RunProfileSelectionId
  thinkingDepth: ReasoningLevel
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
  thinkingDepth: ReasoningLevel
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
  scopeId: string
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
  scopeId,
  submitDraft,
}: UseQueuedComposerDraftsOptions) {
  const [draftsByScope, setDraftsByScope] = useState<Record<string, QueuedComposerDraft[]>>({})
  const [drainingDraftIdsByScope, setDrainingDraftIdsByScope] = useState<
    Record<string, string>
  >({})
  const [blockedDraftIdsByScope, setBlockedDraftIdsByScope] = useState<Record<string, string>>(
    {}
  )
  const scopeIdRef = useLatest(scopeId)
  const submitDraftLatest = useLatest(submitDraft)
  const drafts = useMemo(
    () => draftsByScope[scopeId] ?? EmptyQueuedComposerDrafts,
    [draftsByScope, scopeId]
  )
  const drainingDraftId = getQueuedComposerDraftScopeValue(drainingDraftIdsByScope, scopeId)
  const blockedDraftId = getQueuedComposerDraftScopeValue(blockedDraftIdsByScope, scopeId)

  function setScopedDrainingDraftId(scopeId: string, value: Nullable<string>): void {
    setDrainingDraftIdsByScope((previous) =>
      setQueuedComposerDraftScopeValue(previous, scopeId, value)
    )
  }

  function setScopedBlockedDraftId(scopeId: string, value: Nullable<string>): void {
    setBlockedDraftIdsByScope((previous) =>
      setQueuedComposerDraftScopeValue(previous, scopeId, value)
    )
  }

  function clearCurrentBlockedDraftIdIf(id: string): void {
    setBlockedDraftIdsByScope((previous) => {
      const current = getQueuedComposerDraftScopeValue(previous, scopeId)
      return setQueuedComposerDraftScopeValue(previous, scopeId, current === id ? null : current)
    })
  }

  function updateCurrentDrafts(
    updater: (items: QueuedComposerDraft[]) => QueuedComposerDraft[]
  ): void {
    setDraftsByScope((previous) => {
      const currentItems = previous[scopeId] ?? EmptyQueuedComposerDrafts
      const nextItems = updater(currentItems)
      const nextByScope = { ...previous }

      if (!nextItems.isEmpty) {
        nextByScope[scopeId] = nextItems
      } else {
        delete nextByScope[scopeId]
      }

      return nextByScope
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
    setScopedBlockedDraftId(scopeId, null)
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
    setScopedBlockedDraftId(scopeId, null)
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

    const owningScopeId = scopeId

    const draft = drafts.find((item) => item.id === id)
    if (!draft) return

    setScopedBlockedDraftId(owningScopeId, null)
    setScopedDrainingDraftId(owningScopeId, draft.id)
    try {
      const sent = await submitDraftLatest.current(draft)

      if (scopeIdRef.current !== owningScopeId) return

      if (sent) {
        removeDraft(draft.id)
      } else {
        setScopedBlockedDraftId(owningScopeId, draft.id)
      }
    } finally {
      setScopedDrainingDraftId(owningScopeId, null)
    }
  }

  useEffect(() => {
    const nextDraft = toNullable(drafts[0])
    const owningScopeId = scopeId

    if (!nextDraft || isRunBlocked || drainingDraftId || blockedDraftId === nextDraft.id) return

    setScopedDrainingDraftId(owningScopeId, nextDraft.id)
    void (async () => {
      try {
        const sent = await submitDraftLatest.current(nextDraft)

        if (scopeIdRef.current !== owningScopeId) return

        if (sent) {
          removeDraft(nextDraft.id)
        } else {
          setScopedBlockedDraftId(owningScopeId, nextDraft.id)
        }
      } finally {
        setScopedDrainingDraftId(owningScopeId, null)
      }
    })()
  }, [blockedDraftId, drafts, drainingDraftId, isRunBlocked, scopeId])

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
