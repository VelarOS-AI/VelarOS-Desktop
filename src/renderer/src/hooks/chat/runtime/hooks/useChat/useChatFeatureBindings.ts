import { useEffect } from 'react'

import { Log } from '@velaros-ai/velaros/core'
import { Result } from '@velaros-ai/velaros/core/result'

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
import { rendererIpc } from '@/ipc'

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
  useEffect(() => {
    const candidates = new Set<string>()
    const unsubscribe = rendererIpc.settings.onFeaturesChanged((change) => {
      candidates.delete(change.id)
      removedComposerFeatures.record(change)
      if (change.kind === 'removed') clearRemovedFeatures()
    })
    if (hydrated) {
      for (const { id } of getChatState().sessions) {
        for (const feature of selectedComposerFeatures(id)) candidates.add(feature.id)
        for (const draft of queuedComposerDraftStore.snapshot(id).drafts)
          for (const feature of draft.features ?? []) candidates.add(feature.id)
      }
    }
    // 只在有待恢复的选择时核对目录。查询期间收到的安装、卸载事件优先。
    if (candidates.size) {
      void rendererIpc.settings
        .listFeatures()
        .then((result) => {
          if (!candidates.size) return
          for (const feature of Result.unwrap(result))
            if (feature.installed) candidates.delete(feature.id)
          for (const id of candidates) removedComposerFeatures.record({ kind: 'removed', id })
          if (candidates.size) clearRemovedFeatures()
          candidates.clear()
        })
        .catch((error) => {
          Log.tag('ChatFeatureBindings').warn('能力目录读取失败，保留会话手选项', { error })
        })
    }
    return () => {
      candidates.clear()
      unsubscribe()
    }
  }, [hydrated])
}
