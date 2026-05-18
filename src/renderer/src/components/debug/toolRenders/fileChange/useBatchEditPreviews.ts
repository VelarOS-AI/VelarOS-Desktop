import { useCallback, useEffect, useMemo, useState } from 'react'

import { Result } from '@shared/result'
import type { SystemFileChangePreviewResult } from '@shared/types'
import type { FileChangeSummaryListEntry } from '@components/chat/conversation/files/FileChangeSummaryList'
import { useMonotonicAsyncRequest } from '@hooks/generic'
import { useStableGlobalMessageTranslate } from '@hooks/useStableMessaging'
import { rendererIpc } from '@/ipc'

import {
  type BatchEditModel,
  buildFileChangeSummaryEntries,
  buildPreviewChangeIdKey,
  buildPreviewSummaryMap,
  getErrorMessage,
} from './batchEditRenderModel'

const log = Log.tag('batch-edit-previews')

export interface UseBatchEditPreviewsOptions {
  model: BatchEditModel
  sessionId?: string
}

export function useBatchEditPreviews({
  model,
  sessionId,
}: UseBatchEditPreviewsOptions): {
  fileChangeEntries: FileChangeSummaryListEntry[]
  expandedChangeIds: ReadonlySet<string>
  toggleDiff: (key: string) => void
  handleOpenEntry: (entry: FileChangeSummaryListEntry) => Promise<void>
  handleToggleEntryChanges: (entry: FileChangeSummaryListEntry) => Promise<void>
} {
  const { messageLatest, tLatest } = useStableGlobalMessageTranslate()
  const previewChangeIdKey = useMemo(() => buildPreviewChangeIdKey(model.files), [model.files])

  const [previews, setPreviews] = useState<ReadonlyMap<string, SystemFileChangePreviewResult>>(
    () => new Map()
  )
  const [isLoadingPreviews, setIsLoadingPreviews] = useState(false)
  const [expandedChangeIds, setExpandedChangeIds] = useState<ReadonlySet<string>>(() => new Set())
  const [togglingEntryKey, setTogglingEntryKey] = useState<Nullable<string>>(null)
  const {
    abandonInFlightRequests: abandonBatchEditPreviews,
    completeIfActive: completeBatchEditPreviewIfActive,
    isActive: isBatchEditPreviewGenerationActive,
    start: startBatchEditPreviewGeneration,
  } = useMonotonicAsyncRequest()

  const diffSummaries = useMemo(() => buildPreviewSummaryMap(previews), [previews])

  const fileChangeEntries = useMemo<FileChangeSummaryListEntry[]>(
    () =>
      buildFileChangeSummaryEntries(model, {
        diffSummaries,
        previews,
        isLoadingPreviews,
        togglingEntryKey,
      }),
    [diffSummaries, isLoadingPreviews, model, previews, togglingEntryKey]
  )

  const loadPreviews = useCallback(async (): Promise<void> => {
    const generation = startBatchEditPreviewGeneration()
    try {
      const changeIds = previewChangeIdKey.split('\n').filter((changeId) => !changeId.isBlank)

      if (!sessionId || changeIds.isEmpty) {
        if (!isBatchEditPreviewGenerationActive(generation)) {
          return
        }

        setPreviews(new Map())
        setIsLoadingPreviews(false)
        return
      }

      setIsLoadingPreviews(true)

      const results = await Promise.all(
        changeIds.map(async (changeId) => {
          try {
            return Result.unwrap(await rendererIpc.workspace.getFileChangePreview(sessionId, changeId))
          } catch (error) {
            log.debug('读取批量编辑文件变更预览失败', {
              sessionId,
              changeId,
              error,
            })
            return null
          }
        })
      )

      if (!isBatchEditPreviewGenerationActive(generation)) {
        return
      }

      const nextPreviews = new Map<string, SystemFileChangePreviewResult>()
      results.forEach((preview) => {
        if (preview) {
          nextPreviews.set(preview.changeId, preview)
        }
      })
      setPreviews(nextPreviews)
    } catch (error) {
      log.debug('刷新批量编辑预览失败', { sessionId, error })
      if (!isBatchEditPreviewGenerationActive(generation)) {
        return
      }
    } finally {
      completeBatchEditPreviewIfActive(generation, () => setIsLoadingPreviews(false))
    }
  }, [
    completeBatchEditPreviewIfActive,
    isBatchEditPreviewGenerationActive,
    previewChangeIdKey,
    sessionId,
    startBatchEditPreviewGeneration,
  ])

  useEffect(() => {
    setExpandedChangeIds(new Set())

    void loadPreviews()

    return () => {
      abandonBatchEditPreviews()
    }
  }, [abandonBatchEditPreviews, loadPreviews])

  const toggleDiff = useCallback((key: string): void => {
    setExpandedChangeIds((current) => {
      const next = new Set(current)
      if (next.has(key)) {
        next.delete(key)
      } else {
        next.add(key)
      }
      return next
    })
  }, [])

  const handleOpenEntry = useCallback(
    async (entry: FileChangeSummaryListEntry): Promise<void> => {
      if (!sessionId) {
        return
      }

      try {
        Result.unwrap(await rendererIpc.workspace.openPath(sessionId, entry.path))
      } catch (error) {
        messageLatest.current.open({
          title: tLatest.current('chat.fileChangeOpenErrorTitle'),
          description: getErrorMessage(error, tLatest.current('chat.fileChangeErrorFallback')),
          tone: 'error',
        })
      }
    },
    [messageLatest, sessionId, tLatest]
  )

  const handleToggleEntryChanges = useCallback(
    async (entry: FileChangeSummaryListEntry): Promise<void> => {
      if (!sessionId || !entry.changeIds || entry.changeIds.isEmpty || togglingEntryKey) {
        return
      }

      setTogglingEntryKey(entry.key)

      try {
        const rawIds = entry.changeIds
        const changeIds = entry.rolledBack ? rawIds : [...rawIds].reverse()

        for (const changeId of changeIds) {
          if (entry.rolledBack) {
            Result.unwrap(await rendererIpc.workspace.restoreFileChange(sessionId, changeId))
          } else {
            Result.unwrap(await rendererIpc.workspace.rollbackFileChange(sessionId, changeId))
          }
        }
      } catch (error) {
        messageLatest.current.open({
          title: entry.rolledBack
            ? tLatest.current('chat.fileChangeRestoreErrorTitle')
            : tLatest.current('chat.fileChangeUndoErrorTitle'),
          description: getErrorMessage(error, tLatest.current('chat.fileChangeErrorFallback')),
          tone: 'error',
        })
      } finally {
        await loadPreviews()
        setTogglingEntryKey(null)
      }
    },
    [
      messageLatest,
      loadPreviews,
      sessionId,
      togglingEntryKey,
      tLatest,
    ]
  )

  return {
    fileChangeEntries,
    expandedChangeIds,
    toggleDiff,
    handleOpenEntry,
    handleToggleEntryChanges,
  }
}
