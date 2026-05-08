import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AppError } from '@shared/error'
import { Result } from '@shared/result'
import type { ChatMessage, SystemFileChangePreviewResult } from '@shared/types'
import { useGlobalMessage } from '@/contexts/GlobalMessageContext'
import { useI18n } from '@/i18n'
import {
  buildMessageFileChangeSummaryModel,
  extractMessageFileChangeDescriptors,
} from '@/utils/chat/messageFileChangeSummary.utils'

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
  const { t } = useI18n()
  const globalMessage = useGlobalMessage()
  const requestIdRef = useRef(0)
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
  const [togglingEntryKey, setTogglingEntryKey] = useState<string | null>(null)
  const model = useMemo(() => buildMessageFileChangeSummaryModel(previews), [previews])
  const allRolledBack =
    model.entries.length > 0 && model.entries.every((entry) => entry.rolledBack)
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
    const requestId = requestIdRef.current + 1
    requestIdRef.current = requestId

    if (!sessionId || descriptors.length === 0) {
      setPreviews([])
      setLoading(false)
      setLoadFailed(false)
      return
    }

    setLoading(true)
    setLoadFailed(false)

    try {
      const results = await Promise.all(
        descriptors.map(async (descriptor) => {
          try {
            return Result.unwrap(
              await window.api.getFileChangePreview(sessionId, descriptor.changeId)
            )
          } catch {
            return null
          }
        })
      )
      const nextPreviews = results.filter(
        (preview): preview is SystemFileChangePreviewResult => !!preview
      )

      if (requestIdRef.current !== requestId) {
        return
      }

      setPreviews(nextPreviews)
      setLoadFailed(nextPreviews.length < descriptors.length)
    } finally {
      if (requestIdRef.current === requestId) {
        setLoading(false)
      }
    }
  }, [descriptors, sessionId])

  useEffect(() => {
    setExpandedKeys(new Set())
    void loadPreviews()
  }, [descriptorKey, loadPreviews])

  const toggleAllChanges = useCallback(async (): Promise<void> => {
    if (!sessionId || !model.changeIds.length || isTogglingChanges) {
      return
    }

    setIsTogglingChanges(true)

    try {
      const changeIds = allRolledBack ? model.changeIds : [...model.changeIds].reverse()

      for (const changeId of changeIds) {
        if (allRolledBack) {
          Result.unwrap(await window.api.restoreFileChange(sessionId, changeId))
        } else {
          Result.unwrap(await window.api.rollbackFileChange(sessionId, changeId))
        }
      }
    } catch (error) {
      globalMessage.open({
        title: allRolledBack
          ? t('chat.fileChangeSummaryRestoreErrorTitle')
          : t('chat.fileChangeSummaryUndoErrorTitle'),
        description: getErrorMessage(error, t('chat.fileChangeErrorFallback')),
        tone: 'error',
      })
    } finally {
      await loadPreviews()
      setIsTogglingChanges(false)
    }
  }, [allRolledBack, globalMessage, isTogglingChanges, loadPreviews, model.changeIds, sessionId, t])

  const openEntry = useCallback(
    async (entry: MessageFileChangeOpenTarget): Promise<void> => {
      try {
        Result.unwrap(await window.api.openPath(sessionId, entry.path))
      } catch (error) {
        globalMessage.open({
          title: t('chat.fileChangeOpenErrorTitle'),
          description: getErrorMessage(error, t('chat.fileChangeErrorFallback')),
          tone: 'error',
        })
      }
    },
    [globalMessage, sessionId, t]
  )

  const toggleEntryChanges = useCallback(
    async (entry: MessageFileChangeToggleTarget): Promise<void> => {
      if (!sessionId || !entry.changeIds?.length || togglingEntryKey || isTogglingChanges) {
        return
      }

      setTogglingEntryKey(entry.key)

      try {
        const changeIds = entry.rolledBack ? entry.changeIds : [...entry.changeIds].reverse()

        for (const changeId of changeIds) {
          if (entry.rolledBack) {
            Result.unwrap(await window.api.restoreFileChange(sessionId, changeId))
          } else {
            Result.unwrap(await window.api.rollbackFileChange(sessionId, changeId))
          }
        }
      } catch (error) {
        globalMessage.open({
          title: entry.rolledBack
            ? t('chat.fileChangeRestoreErrorTitle')
            : t('chat.fileChangeUndoErrorTitle'),
          description: getErrorMessage(error, t('chat.fileChangeErrorFallback')),
          tone: 'error',
        })
      } finally {
        await loadPreviews()
        setTogglingEntryKey(null)
      }
    },
    [globalMessage, isTogglingChanges, loadPreviews, sessionId, t, togglingEntryKey]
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
    isUnavailable: model.entries.length === 0 && loadFailed,
    model,
    openEntry,
    toggleAllChanges,
    toggleEntryChanges,
    toggleEntryExpanded,
  }
}
