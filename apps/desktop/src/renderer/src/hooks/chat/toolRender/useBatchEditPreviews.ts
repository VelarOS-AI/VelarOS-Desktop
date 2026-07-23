import { useCallback, useEffect, useMemo, useState } from 'react'

import { isEmpty,isPresent, Log } from '@velaros/core'
import { Result } from '@velaros/core/result'
import type { SystemFileChangePreviewResult } from '@velaros/core/types'

import type { FileChangeSummaryListEntry } from '@components/chat/conversation/files/FileChangeSummaryList'
import { useChatToolRenderCapabilities } from '@hooks/chat/toolRender/chatToolRenderCapabilitiesContext'
import { useMonotonicAsyncRequest } from '@hooks/generic'
import { useStableGlobalMessageTranslate } from '@hooks/useStableMessaging'
import { visitFileChangeIdsInToggleOrder } from '@utils/chat/messageFileChangeSummary.utils'
import {
  type BatchEditModel,
  buildFileChangeSummaryEntries,
  buildPreviewChangeIdKey,
  buildPreviewSummaryMap,
  getErrorMessage,
  parseFileChangePreviewKey,
} from '@/components/debug/toolRenders/fileChange/batchEditRenderModel'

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
  const capabilities = useChatToolRenderCapabilities()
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
      const previewRequests = previewChangeIdKey
        .split('\n')
        .map(parseFileChangePreviewKey)
        .filter(isPresent)
      const getFileChangePreview = capabilities.getFileChangePreview

      if (!sessionId || isEmpty(previewRequests) || !getFileChangePreview) {
        if (!isBatchEditPreviewGenerationActive(generation)) return

        setPreviews(new Map())
        setIsLoadingPreviews(false)
        return
      }

      setIsLoadingPreviews(true)

      const results = await Promise.all(
        previewRequests.map(async (request) => {
          try {
            return {
              key: request.key,
              preview: Result.unwrap(
                await getFileChangePreview(sessionId, request.changeId, request.path)
              ),
            }
          } catch (error) {
            log.debug('读取批量编辑文件变更预览失败', {
              sessionId,
              changeId: request.changeId,
              path: request.path,
              error,
            })
            return null
          }
        })
      )

      if (!isBatchEditPreviewGenerationActive(generation)) return

      const nextPreviews = new Map<string, SystemFileChangePreviewResult>()
      results.forEach((result) => {
        if (result) {
          nextPreviews.set(result.key, result.preview)
        }
      })
      setPreviews(nextPreviews)
    } catch (error) {
      log.debug('刷新批量编辑预览失败', { sessionId, error })
      if (!isBatchEditPreviewGenerationActive(generation)) return
    } finally {
      completeBatchEditPreviewIfActive(generation, () => setIsLoadingPreviews(false))
    }
  }, [
    capabilities.getFileChangePreview,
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
      const openWorkspacePath = capabilities.openWorkspacePath

      if (!sessionId || !openWorkspacePath) return

      try {
        Result.unwrap(await openWorkspacePath(sessionId, entry.path))
      } catch (error) {
        messageLatest.current.open({
          title: tLatest.current('chat.fileChangeOpenErrorTitle'),
          description: getErrorMessage(error, tLatest.current('chat.fileChangeErrorFallback')),
          tone: 'error',
        })
      }
    },
    [capabilities.openWorkspacePath, messageLatest, sessionId, tLatest]
  )

  const handleToggleEntryChanges = useCallback(
    async (entry: FileChangeSummaryListEntry): Promise<void> => {
      const restoreFileChange = capabilities.restoreFileChange
      const rollbackFileChange = capabilities.rollbackFileChange

      if (
        !sessionId ||
        !entry.changeIds ||
        isEmpty(entry.changeIds) ||
        togglingEntryKey ||
        !restoreFileChange ||
        !rollbackFileChange
      ) return

      setTogglingEntryKey(entry.key)

      try {
        const restore = !!entry.rolledBack

        await visitFileChangeIdsInToggleOrder(entry.changeIds, restore, async (changeId) => {
          if (restore) {
            Result.unwrap(await restoreFileChange(sessionId, changeId))
          } else {
            Result.unwrap(await rollbackFileChange(sessionId, changeId))
          }
        })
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
      capabilities.restoreFileChange,
      capabilities.rollbackFileChange,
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
