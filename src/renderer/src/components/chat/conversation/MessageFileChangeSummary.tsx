import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowClockwiseIcon,
  ArrowCounterClockwiseIcon,
  CaretRightIcon,
  SpinnerGapIcon,
} from '@phosphor-icons/react'
import { AppError } from '@shared/error'
import { Result } from '@shared/result'
import type { ChatMessage, SystemFileChangePreviewResult } from '@shared/types'
import { Button } from '@/components/ui'
import { useGlobalMessage } from '@/contexts/GlobalMessageContext'
import { useI18n } from '@/i18n'
import type { FileDiffSummary } from '@/utils/fileChangeDiff.utils'
import {
  buildMessageFileChangeSummaryModel,
  extractMessageFileChangeDescriptors,
  type MessageFileChangeSummaryEntry,
} from '@/utils/messageFileChangeSummary.utils'
import { StyleUtils } from '@/utils/style.utils'
import styles from '@/styles/MessageFileChangeSummary.module.css'

const cx = StyleUtils.bindCx(styles)

interface MessageFileChangeSummaryProps {
  message: ChatMessage
  sessionId: string
  formatPathForDisplay?: (path: string) => string
}

function getErrorMessage(error: unknown, fallback: string): string {
  const appError = AppError.from(error)
  return appError.message || fallback
}

function DiffRows({
  summary,
  changeIndex,
}: {
  summary: FileDiffSummary
  changeIndex: number
}): React.ReactElement {
  const { t } = useI18n()

  return (
    <div className={styles.diffTable} aria-label={`change-${changeIndex + 1}`}>
      {summary.rows.map((row, index) =>
        row.kind === 'collapsed' ? (
          <div key={`collapsed:${index}`} className={styles.collapsedRow}>
            {t('chat.fileChangeCollapsed', {
              count: row.hiddenCount ?? 0,
            })}
          </div>
        ) : (
          <div
            key={`${row.kind}:${index}`}
            className={cx(
              'diffRow',
              row.kind === 'add' && 'diffRowAdd',
              row.kind === 'remove' && 'diffRowRemove'
            )}
          >
            <span className={styles.lineNumber}>
              {row.newLineNumber ?? row.oldLineNumber ?? ''}
            </span>
            <span className={styles.diffMarker}>
              {row.kind === 'add' ? '+' : row.kind === 'remove' ? '-' : ' '}
            </span>
            <code className={styles.diffText}>{row.text || ' '}</code>
          </div>
        )
      )}
    </div>
  )
}

function FileChangeRow({
  entry,
  expanded,
  onToggle,
  formatPathForDisplay,
}: {
  entry: MessageFileChangeSummaryEntry
  expanded: boolean
  onToggle: () => void
  formatPathForDisplay?: (path: string) => string
}): React.ReactElement {
  const displayPath = formatPathForDisplay ? formatPathForDisplay(entry.path) : entry.path

  return (
    <div className={styles.fileBlock}>
      <button
        type="button"
        className={styles.fileButton}
        aria-expanded={expanded}
        onClick={onToggle}
      >
        <span className={styles.filePath} title={displayPath}>
          {displayPath}
        </span>
        <span className={styles.fileStats} aria-label={`+${entry.added} -${entry.removed}`}>
          <span className={styles.added}>+{entry.added}</span>
          <span className={styles.removed}>-{entry.removed}</span>
        </span>
        <CaretRightIcon
          size={16}
          weight="bold"
          className={cx('chevron', expanded && 'chevronExpanded')}
          aria-hidden="true"
        />
      </button>
      {expanded && (
        <div className={styles.fileBody}>
          {entry.diffSummaries.map((summary, index) => (
            <DiffRows
              key={`${entry.changeIds[index] ?? index}`}
              summary={summary}
              changeIndex={index}
            />
          ))}
        </div>
      )}
    </div>
  )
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

    const model = useMemo(() => buildMessageFileChangeSummaryModel(previews), [previews])
    const allRolledBack =
      model.entries.length > 0 && model.entries.every((entry) => entry.rolledBack)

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
        <div className={styles.fileList}>
          {model.entries.map((entry) => (
            <FileChangeRow
              key={entry.key}
              entry={entry}
              expanded={expandedKeys.has(entry.key)}
              formatPathForDisplay={formatPathForDisplay}
              onToggle={() => {
                setExpandedKeys((current) => {
                  const next = new Set(current)
                  if (next.has(entry.key)) {
                    next.delete(entry.key)
                  } else {
                    next.add(entry.key)
                  }
                  return next
                })
              }}
            />
          ))}
        </div>
      </div>
    )
  }
)

MessageFileChangeSummary.displayName = 'MessageFileChangeSummary'
