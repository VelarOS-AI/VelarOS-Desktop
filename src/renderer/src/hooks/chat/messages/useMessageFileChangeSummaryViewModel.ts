import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { isEmpty, isPresent, Log, toNullable } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import { Result } from '@velaros-ai/core/result'
import { useChatToolRenderCapabilities } from '@velaros-ai/ui/conversation'

import { type DesktopProjectFileChangePreviewResult } from '@velaros/ipc'

import type { ChatMessage, ChatMessageRunMarker } from '@hooks/chat'
import { useMonotonicAsyncRequest } from '@hooks/generic'
import { useStableGlobalMessageTranslate } from '@hooks/useStableMessaging'
import {
  buildMessageFileChangeSummaryModel,
  extractMessageFileChangeDescriptors,
  visitFileChangeIdsInToggleOrder,
} from '@utils/chat/messageFileChangeSummary.utils'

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
  runMarker?: LooseOptional<ChatMessageRunMarker>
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

function getErrorMessage(error: any, fallback: string): string {
  const appError = AppError.from(error)
  return appError.message || fallback
}

export function useMessageFileChangeSummaryViewModel({
  message,
  runMarker,
  sessionId,
}: UseMessageFileChangeSummaryViewModelOptions): UseMessageFileChangeSummaryViewModelReturn {
  const capabilities = useChatToolRenderCapabilities()
  const { messageLatest, tLatest } = useStableGlobalMessageTranslate()
  const { abandonInFlightRequests, completeIfActive, isActive, start } = useMonotonicAsyncRequest()
  const descriptors = useMemo(() => extractMessageFileChangeDescriptors(message), [message])
  const workspaceCheckpointDiff = toNullable(runMarker?.workspaceCheckpointDiff)
  const workspaceDiffs = useMemo(
    () => workspaceCheckpointDiff?.changes ?? [],
    [workspaceCheckpointDiff]
  )
  const descriptorsRef = useRef(descriptors)
  const descriptorKey = useMemo(() => {
    let key = ''

    for (const descriptor of descriptors) {
      const descriptorKeyPart = `${descriptor.changeId}\u0000${descriptor.path}`
      key = key ? `${key}\n${descriptorKeyPart}` : descriptorKeyPart
    }

    return key
  }, [descriptors])
  descriptorsRef.current = descriptors
  const [previews, setPreviews] = useState<DesktopProjectFileChangePreviewResult[]>([])
  const [loading, setLoading] = useState(false)
  const [loadFailed, setLoadFailed] = useState(false)
  const [expandedKeys, setExpandedKeys] = useState<ReadonlySet<string>>(() => new Set())
  const [isTogglingChanges, setIsTogglingChanges] = useState(false)
  const [togglingEntryKey, setTogglingEntryKey] = useState<Nullable<string>>(null)
  const model = useMemo(
    () => buildMessageFileChangeSummaryModel(previews, workspaceDiffs),
    [previews, workspaceDiffs]
  )
  const allRolledBack = !isEmpty(model.entries) && model.entries.every((entry) => entry.rolledBack)
  const entries = useMemo<MessageFileChangeSummaryEntry[]>(() => {
    const nextEntries: MessageFileChangeSummaryEntry[] = []

    for (const entry of model.entries) {
      nextEntries.push({
        ...entry,
        actionsDisabled: isTogglingChanges,
        isToggling: togglingEntryKey === entry.key,
      })
    }

    return nextEntries
  }, [isTogglingChanges, model.entries, togglingEntryKey])

  const loadPreviews = useCallback(async (): Promise<void> => {
    const generation = start()
    const getFileChangePreview = capabilities.getFileChangePreview
    const currentDescriptors = descriptorsRef.current

    if (!sessionId || currentDescriptors.length === 0) {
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
      const inlinePreviews: DesktopProjectFileChangePreviewResult[] = []
      const fetchDescriptors = currentDescriptors.filter((descriptor) => {
        if (descriptor.preview) {
          inlinePreviews.push(descriptor.preview)
          return false
        }

        return true
      })

      if (isEmpty(fetchDescriptors) || !getFileChangePreview) {
        if (!isActive(generation)) return

        setPreviews(inlinePreviews)
        setLoadFailed(!isEmpty(fetchDescriptors))
        return
      }

      const previewTasks: Array<Promise<Nullable<DesktopProjectFileChangePreviewResult>>> = []
      for (const descriptor of fetchDescriptors) {
        previewTasks.push(
          (async () => {
            try {
              const previewResult = await getFileChangePreview(
                sessionId,
                descriptor.changeId,
                descriptor.path
              )
              return await Result.unwrap(previewResult)
            } catch (error) {
              log.debug('加载消息文件变更预览失败，跳过该预览', {
                sessionId,
                changeId: descriptor.changeId,
                path: descriptor.path,
                error: String(error),
              })
              return null
            }
          })()
        )
      }
      const results = await Promise.all(previewTasks)
      const nextPreviews: DesktopProjectFileChangePreviewResult[] = [...inlinePreviews]
      for (const preview of results) {
        if (preview) nextPreviews.push(preview)
      }

      if (!isActive(generation)) return

      setPreviews(nextPreviews)
      setLoadFailed(results.filter(isPresent).length < fetchDescriptors.length)
    } finally {
      completeIfActive(generation, () => setLoading(false))
    }
  }, [capabilities.getFileChangePreview, completeIfActive, isActive, sessionId, start])

  useEffect(() => {
    setExpandedKeys(new Set())
    void loadPreviews()

    return () => {
      abandonInFlightRequests()
    }
  }, [abandonInFlightRequests, descriptorKey, loadPreviews])

  const toggleAllChanges = useCallback(async (): Promise<void> => {
    const restoreFileChange = capabilities.restoreFileChange
    const rollbackFileChange = capabilities.rollbackFileChange

    if (
      !sessionId ||
      isEmpty(model.changeIds) ||
      isTogglingChanges ||
      !restoreFileChange ||
      !rollbackFileChange
    )
      return

    setIsTogglingChanges(true)

    try {
      await visitFileChangeIdsInToggleOrder(model.changeIds, allRolledBack, async (changeId) => {
        if (allRolledBack) {
          Result.unwrap(await restoreFileChange(sessionId, changeId))
        } else {
          Result.unwrap(await rollbackFileChange(sessionId, changeId))
        }
      })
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
  }, [
    allRolledBack,
    capabilities.restoreFileChange,
    capabilities.rollbackFileChange,
    isTogglingChanges,
    loadPreviews,
    model.changeIds,
    messageLatest,
    sessionId,
    tLatest,
  ])

  const openEntry = useCallback(
    async (entry: MessageFileChangeOpenTarget): Promise<void> => {
      const openProjectPath = capabilities.openProjectPath

      if (!openProjectPath) return

      try {
        Result.unwrap(await openProjectPath(sessionId, entry.path))
      } catch (error) {
        messageLatest.current.open({
          title: tLatest.current('chat.fileChangeOpenErrorTitle'),
          description: getErrorMessage(error, tLatest.current('chat.fileChangeErrorFallback')),
          tone: 'error',
        })
      }
    },
    [capabilities.openProjectPath, messageLatest, sessionId, tLatest]
  )

  const toggleEntryChanges = useCallback(
    async (entry: MessageFileChangeToggleTarget): Promise<void> => {
      const restoreFileChange = capabilities.restoreFileChange
      const rollbackFileChange = capabilities.rollbackFileChange

      if (
        !sessionId ||
        !entry.changeIds ||
        isEmpty(entry.changeIds) ||
        togglingEntryKey ||
        isTogglingChanges ||
        !restoreFileChange ||
        !rollbackFileChange
      )
        return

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
      isTogglingChanges,
      loadPreviews,
      messageLatest,
      sessionId,
      togglingEntryKey,
      tLatest,
    ]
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
    hasDescriptors:
      descriptors.length > 0 || workspaceDiffs.length > 0 || !!workspaceCheckpointDiff?.error,
    isLoadingInitial: loading && previews.length === 0,
    isTogglingChanges,
    isUnavailable: isEmpty(model.entries) && (loadFailed || !!workspaceCheckpointDiff?.error),
    model,
    openEntry,
    toggleAllChanges,
    toggleEntryChanges,
    toggleEntryExpanded,
  }
}
