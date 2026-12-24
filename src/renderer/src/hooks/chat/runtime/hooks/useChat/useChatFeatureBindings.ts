import { useEffect } from 'react'

import { featureCatalogStore } from '@/features/features/featureCatalogStore'
import { useFeatureCatalog } from '@/features/features/useFeatureCatalog'
import {
  cleanComposerFeatures,
  removedComposerFeatures,
} from '@/hooks/chat/composer/composerFeatureSelections'
import { queuedComposerDraftStore } from '@/hooks/chat/composer/QueuedComposerDraftStore'
import {
  clearRemovedDraftFeatures,
  selectedComposerFeatures,
} from '@/hooks/chat/composer/useChatComposerDraftState'
import {
  getChatState,
  setQueuedChatSubmissionsBySession,
} from '@/hooks/chat/runtime/models/chatStore'

function clearRemovedFeatures(): void {
  clearRemovedDraftFeatures()
  queuedComposerDraftStore.clearRemovedFeatures()
  setQueuedChatSubmissionsBySession((queues) => {
    let next = queues
    for (const [id, queue] of Object.entries(queues)) {
      const items = queue.map((entry) => {
        const submission = cleanComposerFeatures(entry.submission)
        return submission === entry.submission ? entry : { ...entry, submission }
      })
      if (items.every((entry, index) => entry === queue[index])) continue
      if (next === queues) next = { ...queues }
      next[id] = items
    }
    return next
  })
}

/** 订阅挂在聊天根节点，切到设置页卸载时仍覆盖后台会话。 */
export function useChatFeatureBindings(hydrated: boolean): void {
  const catalog = useFeatureCatalog()
  useEffect(
    () =>
      featureCatalogStore.onChange((change) => {
        removedComposerFeatures.record(change)
        if (change.kind === 'removed') clearRemovedFeatures()
      }),
    []
  )

  useEffect(() => {
    if (!hydrated || catalog.loading || catalog.failed) return
    const installed = new Set(
      catalog.features.filter((feature) => feature.installed).map((feature) => feature.id)
    )
    const missing = new Set<string>()
    for (const { id } of getChatState().sessions) {
      for (const feature of selectedComposerFeatures(id))
        if (!installed.has(feature.id)) missing.add(feature.id)
      for (const draft of queuedComposerDraftStore.snapshot(id).drafts)
        for (const feature of draft.features ?? [])
          if (!installed.has(feature.id)) missing.add(feature.id)
    }
    for (const id of missing) removedComposerFeatures.record({ kind: 'removed', id })
    if (missing.size) clearRemovedFeatures()
  }, [hydrated, catalog.features, catalog.loading, catalog.failed])
}
