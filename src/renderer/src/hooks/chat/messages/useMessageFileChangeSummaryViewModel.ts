import { useCallback, useEffect, useMemo, useState } from 'react'

import { AppError } from '@shared/error'
import { Result } from '@shared/result'
import type { ChatMessage, SystemFileChangePreviewResult } from '@shared/types'
import { useMonotonicAsyncRequest } from '@hooks/generic'
import { useStableGlobalMessageTranslate } from '@hooks/useStableMessaging'
import {
  buildMessageFileChangeSummaryModel,
  extractMessageFileChangeDescriptors,
} from '@utils/chat/messageFileChangeSummary.utils'
import { rendererIpc } from '@/ipc'

const log = Log.tag('message-file-change-summary')

type MessageFileChangeSummaryModel = ReturnType<typeof buildMessageFileChangeSummaryModel>
type MessageFileChangeSummaryEntry = MessageFileChangeSummaryModel['entries'][number] & {
  actionsDisabled: boolean
  isToggling: boolean
}
type MessageFileChangeOpenTarget = {
  path: string
}
type MessageFileChangeToggleTarget = {
  changeIds?: string[]
  key: string
  rolledBack?: boolean
}

interface UseMessageFileChangeSummaryViewModelOptions {
  message: ChatMessage
  sessionId: string
}

interface UseMessageFileChangeSummaryViewModelReturn {
  allRolledBack: boolean
  entries: MessageFileChangeSummaryEntry[]
  expandedKeys: ReadonlySet<string>
  hasDescriptors: boolean
  isLoadingInitial: boolean
  isTogglingChanges: boolean
  isUnavailable: boolean
  model: MessageFileChangeSummaryModel
  openEntry: (entry: MessageFileChangeOpenTarget) => Promise<void>
  toggleAllChanges: () => Promise<void>
  toggleEntryChanges: (entry: MessageFileChangeToggleTarget) => Promise<void>
  toggleEntryExpanded: (key: string) => void
}

function getErrorMessage(error: unknown, fallback: string): string {
  const appError = AppError.from(error)
  return appError.message || fallback
}

export function useMessageFileChangeSummaryViewModel({
  message,
  sessionId,
}: UseMessageFileChangeSummaryViewModelOptions): UseMessageFileChangeSummaryViewModelReturn {
  const { messageLatest, tLatest } = useStableGlobalMessageTranslate()
  const { abandonInFlightRequests, completeIfActive, isActive, start } = useMonotonicAsyncRequest()
  const descriptors = useMemo(() => extractMessageFileChangeDescriptors(message), [message.blocks])
  const descriptorKey = useMemo(
    () => descriptors.map((descriptor) => descriptor.changeId).join('\n'),
    [descriptors]
  )
  const [previews, setPreviews] = useState<SystemFileChangePreviewResult[]>([])
  const [loading, setLoading] = useState(false)
  const [loadFailed, setLoadFailed] = useState(false)
  const [expandedKeys, setExpandedKeys] = useState<ReadonlySet<string>>(() => new Set())
  const [isTogglingChanges, setIsTogglingChanges] = useState(false)
  const [togglingEntryKey, setTogglingEntryKey] = useState<Nullable<string>>(null)
  const model = useMemo(() => buildMessageFileChangeSummaryModel(previews), [previews])
  const allRolledBack = !model.entries.isEmpty && model.entries.every((entry) => entry.rolledBack)
  const entries = useMemo<MessageFileChangeSummaryEntry[]>(
    () =>
      model.entries.map((entry) => ({
        ...entry,
        actionsDisabled: isTogglingChanges,
        isToggling: togglingEntryKey === entry.key,
      })),
    [isTogglingChanges, model.entries, togglingEntryKey]
  )

  const loadPreviews = useCallback(async (): Promise<void> => {
    const generation = start()

    if (!sessionId || descriptors.length === 0) {
      completeIfActive(generation, () => {
        setPreviews([])
        setLoading(false)
        setLoadFailed(false)
      })
      return
    }

    setLoading(true)
    setLoadFailed(false)

    try {
      const results = await Promise.all(
        descriptors.map(async (descriptor) => {
          try {
            return Result.unwrap(
              await rendererIpc.workspace.getFileChangePreview(sessionId, descriptor.changeId)
            )
          } catch (error) {
            log.debug('加载消息文件变更预览失败，跳过该预览', {
              sessionId,
              changeId: descriptor.changeId,
              error: String(error),
            })
            return null
          }
        })
      )
      const nextPreviews = results.filter(
        (preview): preview is SystemFileChangePreviewResult => !!preview
      )

      if (!isActive(generation)) {
        return
      }

      setPreviews(nextPreviews)
      setLoadFailed(nextPreviews.length < descriptors.length)
    } finally {
      completeIfActive(generation, () => setLoading(false))
    }
  }, [completeIfActive, descriptors, isActive, sessionId, start])

  useEffect(() => {
    setExpandedKeys(new Set())
    void loadPreviews()

    return () => {
      abandonInFlightRequests()
    }
  }, [abandonInFlightRequests, descriptorKey, loadPreviews])

  const toggleAllChanges = useCallback(async (): Promise<void> => {
    if (!sessionId || model.changeIds.isEmpty || isTogglingChanges) {
      return
    }

    setIsTogglingChanges(true)

    try {
      const changeIds = allRolledBack ? model.changeIds : [...model.changeIds].reverse()

      for (const changeId of changeIds) {
        if (allRolledBack) {
          Result.unwrap(await rendererIpc.workspace.restoreFileChange(sessionId, changeId))
        } else {
          Result.unwrap(await rendererIpc.workspace.rollbackFileChange(sessionId, changeId))
        }
      }
    } catch (error) {
      messageLatest.current.open({
        title: allRolledBack
          ? tLatest.current('chat.fileChangeSummaryRestoreErrorTitle')
          : tLatest.current('chat.fileChangeSummaryUndoErrorTitle'),
        description: getErrorMessage(error, tLatest.current('chat.fileChangeErrorFallback')),
        tone: 'error',
      })
    } finally {
      await loadPreviews()
      setIsTogglingChanges(false)
    }
  }, [allRolledBack, isTogglingChanges, loadPreviews, model.changeIds, sessionId])

  const openEntry = useCallback(
    async (entry: MessageFileChangeOpenTarget): Promise<void> => {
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
    [sessionId]
  )

  const toggleEntryChanges = useCallback(
    async (entry: MessageFileChangeToggleTarget): Promise<void> => {
      if (
        !sessionId ||
        !entry.changeIds ||
        entry.changeIds.isEmpty ||
        togglingEntryKey ||
        isTogglingChanges
      ) {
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
    [isTogglingChanges, loadPreviews, sessionId, togglingEntryKey]
  )

  const toggleEntryExpanded = useCallback((key: string): void => {
    setExpandedKeys((current) => {
      const next = new Set(current)
      if (next.has(key)) {
        next.delete(key)
      } else {
        next.add(key)
      }
      return next
    })
  }, [])

  return {
    allRolledBack,
    entries,
    expandedKeys,
    hasDescriptors: descriptors.length > 0,
    isLoadingInitial: loading && previews.length === 0,
    isTogglingChanges,
    isUnavailable: model.entries.isEmpty && loadFailed,
    model,
    openEntry,
    toggleAllChanges,
    toggleEntryChanges,
    toggleEntryExpanded,
  }
}
