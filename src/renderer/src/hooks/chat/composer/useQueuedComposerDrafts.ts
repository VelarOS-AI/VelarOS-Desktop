import { useEffect, useMemo, useState } from 'react'
import type {
  AgentDeveloperContext,
  AgentSurfaceId,
  ChatPromptFeatureId,
  RunProfileSelectionId,
} from '@velaros-ai/agent/protocol'
import type { ReasoningLevel } from '@velaros-ai/agent/protocol'
import type { BrowserElementSelection } from '@velaros-ai/browser/core/contracts'
import { isEmpty, isNonBlankString, toNullable } from '@velaros-ai/core'
import type { ChatInputQueuedDraft } from '@velaros-ai/ui/conversation/composer'

import { useLatest, useMemoizedFn } from '@hooks/generic'
import { clampChatComposerInput } from '@utils/chat/chatComposerLimits'
import type { ChatVirtualPasteReference } from '@utils/chat/chatVirtualPasteReferences'

export interface QueuedComposerDraft extends ChatInputQueuedDraft {
  browserElementSelections: BrowserElementSelection[]
  runProfile: RunProfileSelectionId
  thinkingDepth: ReasoningLevel
  promptFeatures: ChatPromptFeatureId[]
  goalMode: boolean
  planMode: boolean
  selectedSkillIds: string[]
  virtualPasteReferences: ChatVirtualPasteReference[]
  agentSurfaceId: Nullable<AgentSurfaceId>
  surfaceContextBlock: Nullable<string>
  developerContext: Nullable<AgentDeveloperContext>
  createdAt: number
}

interface EnqueueQueuedComposerDraftInput {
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

function getQueuedComposerDraftScopeValue(
  valuesByScope: Readonly<Record<string, string>>,
  scopeId: string
): Nullable<string> {
  const value = valuesByScope[scopeId.trim()]
  return isNonBlankString(value) ? value : null
}

function setQueuedComposerDraftScopeValue(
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

interface QueuedComposerDraftsApi {
  drafts: QueuedComposerDraft[]
  enqueueDraft: (input: EnqueueQueuedComposerDraftInput) => void
  isDraining: boolean
  moveDraft: (id: string, direction: 'up' | 'down') => void
  removeDraft: (id: string) => void
  runDraftNow: (id: string) => Promise<void>
  takeDraftToInput: (id: string) => Nullable<QueuedComposerDraft>
  updateDraft: (id: string, value: string) => void
}

/**
 * 域：**流式期间排队的输入草稿**（按 scope 分组，一个 scope = 一个会话/面板）。
 *
 * ## 三个 id 是同一队列的三种状态（缺一会卡死）
 *  - 队首 draft：待发；`drainingDraftId`：正在投递中（互斥闸，防连点重复发）；
 *    `blockedDraftId`：投递被拒（如预检未过）——**必须记住它**，否则泄洪 effect 会立刻重试同一条，
 *    形成无限投递循环。用户编辑/移动/新增草稿都会清掉 blocked 标记，等于「用户已处理，可再试」。
 *
 * ## scope 切换的竞态
 * 投递是异步的，期间用户可能切到别的会话。所有异步回调回来后都要比对 `scopeIdRef.current`：
 * 不一致就**只解锁不写状态**，否则会把 A 会话的投递结果写进 B 会话的队列。
 */
export function useQueuedComposerDrafts({
  isRunBlocked,
  scopeId,
  submitDraft,
}: UseQueuedComposerDraftsOptions): QueuedComposerDraftsApi {
  const [draftsByScope, setDraftsByScope] = useState<Record<string, QueuedComposerDraft[]>>({})
  const [drainingDraftIdsByScope, setDrainingDraftIdsByScope] = useState<Record<string, string>>({})
  const [blockedDraftIdsByScope, setBlockedDraftIdsByScope] = useState<Record<string, string>>({})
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

      if (!isEmpty(nextItems)) {
        nextByScope[scopeId] = nextItems
      } else {
        delete nextByScope[scopeId]
      }

      return nextByScope
    })
  }

  const removeDraft = useMemoizedFn((id: string): void => {
    updateCurrentDrafts((items) => items.filter((item) => item.id !== id))
    clearCurrentBlockedDraftIdIf(id)
  })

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
  }, [
    blockedDraftId,
    drafts,
    drainingDraftId,
    isRunBlocked,
    removeDraft,
    scopeId,
    scopeIdRef,
    submitDraftLatest,
  ])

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
