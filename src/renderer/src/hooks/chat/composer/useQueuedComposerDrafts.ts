import { useEffect, useState, useSyncExternalStore } from 'react'
import { useMemoizedFn } from 'ahooks'

import { toNullable } from '@velaros-ai/velaros/core'

import type {
  EnqueueQueuedComposerDraftInput,
  QueuedComposerDraft,
} from './QueuedComposerDraftStore'
import { queuedComposerDraftStore as store } from './QueuedComposerDraftStore'
export type { QueuedComposerDraft } from './QueuedComposerDraftStore'

interface UseQueuedComposerDraftsOptions {
  isRunBlocked: boolean
  /** 停止或失败保留队列，点击某条发送才提交。 */
  pauseAutomaticDrain?: boolean
  scopeId: string
  submitDraft: (draft: QueuedComposerDraft) => Promise<boolean>
}

interface QueuedComposerDraftsApi {
  submitDraftById: (
    id: string,
    send: (draft: QueuedComposerDraft) => Promise<boolean>
  ) => Promise<void>
  getDraft: (id: string) => Nullable<QueuedComposerDraft>
  errorMessage: Nullable<string>
  drafts: QueuedComposerDraft[]
  enqueueDraft: (input: EnqueueQueuedComposerDraftInput, options?: { paused?: boolean }) => string
  drainingId: Nullable<string>
  isDraining: boolean
  moveDraft: (id: string, direction: 'up' | 'down') => void
  removeDraft: (id: string) => void
  runDraftNow: (id: string) => Promise<void>
  setEditingId: (id: Nullable<string>) => void
  updateDraft: (id: string, value: string) => void
}

/** 视图订阅会话队列；自动与显式提交共用同一互斥与回执处理。 */
export function useQueuedComposerDrafts({
  isRunBlocked,
  pauseAutomaticDrain = false,
  scopeId,
  submitDraft,
}: UseQueuedComposerDraftsOptions): QueuedComposerDraftsApi {
  const [editingId, setEditingId] = useState<Nullable<string>>(null)
  const snapshot = useSyncExternalStore(store.subscribe, () => store.snapshot(scopeId))
  const send = useMemoizedFn(submitDraft)

  useEffect(() => {
    void store.drain(
      scopeId,
      {
        busy: isRunBlocked || snapshot.drafts.some((draft) => draft.id === editingId),
        paused: pauseAutomaticDrain,
      },
      send
    )
  }, [scopeId, snapshot, isRunBlocked, pauseAutomaticDrain, send, editingId])

  const getDraft = (id: string): Nullable<QueuedComposerDraft> =>
    toNullable(store.snapshot(scopeId).drafts.find((draft) => draft.id === id))
  const runDraftNow = async (id: string): Promise<void> => {
    if (!isRunBlocked) await store.submit(scopeId, id, send)
  }

  return {
    getDraft,
    drafts: snapshot.drafts,
    errorMessage: snapshot.errorMessage,
    drainingId: snapshot.drainingId,
    isDraining: !!snapshot.drainingId,
    submitDraftById: (id, deliver) => store.submit(scopeId, id, deliver),
    enqueueDraft: (input, options) => store.enqueue(scopeId, input, options),
    moveDraft: (id, direction) => store.move(scopeId, id, direction),
    updateDraft: (id, value) => store.edit(scopeId, id, value),
    removeDraft: (id) => store.remove(scopeId, id),
    setEditingId,
    runDraftNow,
  }
}
