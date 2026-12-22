import { useCallback, useMemo, useRef, useState } from 'react'

import type { FileDiffSummary } from '@velaros-ai/ui/conversation'
import { Log } from '@velaros-ai/velaros/core'
import { Result } from '@velaros-ai/velaros/core/result'

import type { RunFileChanges } from '@shared/conversation/ConversationRunChanges'
import { useI18n } from '@/i18n/core/I18nContext'
import { rendererIpc } from '@/ipc'
import {
  buildDeferredFileDiffSummaries,
  buildMessageFileChangeSummaryModel,
  placeholderFileDiff,
  type DeferredFileDiff,
  type MessageFileChangeSummaryModel,
} from '@/utils/chat/messageFileChangeSummary.utils'

interface MessageFileChangeSummaryViewModel extends MessageFileChangeSummaryModel {
  expandedKeys: ReadonlySet<string>
  toggleEntryExpanded(key: string): void
}

/**
 * 本轮受控写入只展开归档的逐次差异，不读取磁盘倒推历史。
 * 补丁不再随会话历史走，展开某一行时才按引用去取。
 */
export function useMessageFileChangeSummaryViewModel(
  changes: Nullable<RunFileChanges>
): MessageFileChangeSummaryViewModel {
  const { t } = useI18n()
  const labels = useMemo(
    () => ({
      patchOmitted: t('chat.fileChangeSummaryPatchOmitted'),
      patchLoading: t('chat.fileChangeSummaryPatchLoading'),
    }),
    [t]
  )
  const model = useMemo(
    () => buildMessageFileChangeSummaryModel(changes, labels),
    [changes, labels]
  )
  const deferred = useMemo(
    () => new Map(model.deferred.map((item) => [item.key, item])),
    [model.deferred]
  )
  const [loaded, setLoaded] = useState<ReadonlyMap<string, FileDiffSummary[]>>(() => new Map())
  const [failed, setFailed] = useState<ReadonlySet<string>>(() => new Set())
  const [expandedKeys, setExpandedKeys] = useState<ReadonlySet<string>>(() => new Set())
  const pending = useRef(new Set<string>())
  const unavailableLabel = t('chat.fileChangeSummaryPatchUnavailable')

  const load = useCallback((item: DeferredFileDiff): void => {
    if (pending.current.has(item.key)) return
    pending.current.add(item.key)
    void (async (): Promise<void> => {
      try {
        const response = Result.unwrap(
          await rendererIpc.chat.loadRunChangesPatch({
            ref: item.ref,
            root: item.root,
            path: item.path,
          })
        )
        const summaries = buildDeferredFileDiffSummaries(item, response.patches)
        if (summaries.length === 0) setFailed((current) => new Set(current).add(item.key))
        else setLoaded((current) => new Map(current).set(item.key, summaries))
      } catch (error) {
        Log.tag('RunChangesPatch').debug('读取归档补丁失败', { error })
        setFailed((current) => new Set(current).add(item.key))
      } finally {
        pending.current.delete(item.key)
      }
    })()
  }, [])

  const toggleEntryExpanded = useCallback(
    (key: string): void => {
      const expanding = !expandedKeys.has(key)
      setExpandedKeys((current) => {
        const next = new Set(current)
        if (next.has(key)) next.delete(key)
        else next.add(key)
        return next
      })
      if (!expanding || loaded.has(key) || failed.has(key)) return
      const target = deferred.get(key)
      if (target) load(target)
    },
    [deferred, expandedKeys, failed, load, loaded]
  )

  const entries = useMemo(
    () =>
      model.entries.map((entry) => {
        const summaries = loaded.get(entry.key)
        if (summaries) return { ...entry, diffSummaries: summaries }
        if (failed.has(entry.key))
          return { ...entry, diffSummaries: [placeholderFileDiff(unavailableLabel)] }
        return entry
      }),
    [model.entries, loaded, failed, unavailableLabel]
  )

  return { ...model, entries, expandedKeys, toggleEntryExpanded }
}
