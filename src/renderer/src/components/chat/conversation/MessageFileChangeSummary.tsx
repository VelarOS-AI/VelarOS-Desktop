import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowClockwiseIcon, ArrowCounterClockwiseIcon, SpinnerGapIcon } from '@phosphor-icons/react'
import { AppError } from '@shared/error'
import { Result } from '@shared/result'
import type { ChatMessage, SystemFileChangePreviewResult } from '@shared/types'
import { Button } from '@/components/ui'
import { useGlobalMessage } from '@/contexts/GlobalMessageContext'
import { useI18n } from '@/i18n'
import {
  buildMessageFileChangeSummaryModel,
  extractMessageFileChangeDescriptors,
} from '@/utils/messageFileChangeSummary.utils'
import { FileChangeSummaryList, type FileChangeSummaryListEntry } from './FileChangeSummaryList'
import styles from '@/styles/MessageFileChangeSummary.module.css'

interface MessageFileChangeSummaryProps {
  message: ChatMessage
  sessionId: string
  formatPathForDisplay?: (path: string) => string
}

function getErrorMessage(error: unknown, fallback: string): string {
  const appError = AppError.from(error)
  return appError.message || fallback
}

export const MessageFileChangeSummary = memo(
  ({
    message,
    sessionId,
    formatPathForDisplay,
  }: MessageFileChangeSummaryProps): React.ReactElement | null => {
    const { t } = useI18n()
    const globalMessage = useGlobalMessage()
    const requestIdRef = useRef(0)
    const descriptors = useMemo(
      () => extractMessageFileChangeDescriptors(message),
      [message.blocks]
    )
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
    const listEntries = useMemo<FileChangeSummaryListEntry[]>(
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

    const handleToggleAllChanges = async (): Promise<void> => {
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
    }

    const handleOpenEntry = async (entry: FileChangeSummaryListEntry): Promise<void> => {
      try {
        Result.unwrap(await window.api.openPath(sessionId, entry.path))
      } catch (error) {
        globalMessage.open({
          title: t('chat.fileChangeOpenErrorTitle'),
          description: getErrorMessage(error, t('chat.fileChangeErrorFallback')),
          tone: 'error',
        })
      }
    }

    const handleToggleEntryChanges = async (
      entry: FileChangeSummaryListEntry
    ): Promise<void> => {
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
    }

    if (descriptors.length === 0) {
      return null
    }

    if (loading && previews.length === 0) {
      return (
        <div className={styles.root}>
          <div className={styles.feedback}>
            <SpinnerGapIcon size={14} className={styles.spinIcon} />
            <span>{t('chat.fileChangeSummaryLoading')}</span>
          </div>
        </div>
      )
    }

    if (model.entries.length === 0) {
      return loadFailed ? (
        <div className={styles.root}>
          <div className={styles.feedback}>{t('chat.fileChangeSummaryUnavailable')}</div>
        </div>
      ) : null
    }

    return (
      <div className={styles.root}>
        <div className={styles.header}>
          <div className={styles.headerSummary}>
            <span>
              {t('chat.fileChangeSummaryFilesChanged', {
                count: model.entries.length,
              })}
            </span>
            <span className={styles.added}>+{model.totalAdded}</span>
            <span className={styles.removed}>-{model.totalRemoved}</span>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className={styles.toggleAllButton}
            disabled={isTogglingChanges || loading || !model.changeIds.length}
            onClick={() => {
              void handleToggleAllChanges()
            }}
          >
            {isTogglingChanges ? (
              <SpinnerGapIcon size={15} className={styles.spinIcon} />
            ) : allRolledBack ? (
              <ArrowClockwiseIcon size={15} />
            ) : (
              <ArrowCounterClockwiseIcon size={15} />
            )}
            {allRolledBack
              ? t('chat.fileChangeSummaryRestoreAll')
              : t('chat.fileChangeSummaryUndoAll')}
          </Button>
        </div>
        <FileChangeSummaryList
          entries={listEntries}
          expandedKeys={expandedKeys}
          formatPathForDisplay={formatPathForDisplay}
          onOpenEntry={(entry) => {
            void handleOpenEntry(entry)
          }}
          onToggleEntry={(key) => {
            setExpandedKeys((current) => {
              const next = new Set(current)
              if (next.has(key)) {
                next.delete(key)
              } else {
                next.add(key)
              }
              return next
            })
          }}
          onToggleEntryChanges={(entry) => {
            void handleToggleEntryChanges(entry)
          }}
        />
      </div>
    )
  }
)

MessageFileChangeSummary.displayName = 'MessageFileChangeSummary'
