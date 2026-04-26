import React, { memo, useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowCounterClockwiseIcon,
  ArrowClockwiseIcon,
  ArrowSquareOutIcon,
  CheckCircleIcon,
  CodeIcon,
  SpinnerGapIcon,
  WarningCircleIcon,
} from '@phosphor-icons/react'
import { AppError } from '@shared/error'
import type {
  SystemFileChangePreviewResult,
  ToolCallBlock,
  WorkspaceFileChangeDescriptor,
} from '@shared/types'
import { Result } from '@shared/result'
import { IconButton, Inline, Stack, ToolDisclosureCard } from '@/components/ui'
import { useGlobalMessage } from '@/contexts/GlobalMessageContext'
import { useI18n } from '@/i18n'
import { buildFileDiffSummary } from '@/utils/fileChangeDiff.utils'
import { ToolRenderRegistry } from '@/utils/ToolRenderRegistry'
import { StyleUtils } from '@/utils/style.utils'
import styles from '@/styles/FileChangeToolRender.module.css'

const cx = StyleUtils.bindCx(styles)
const FileChangeToolNames = ['write_file', 'apply_patch', 'replace_in_file'] as const

function readChangeDescriptor(result: unknown): WorkspaceFileChangeDescriptor | null {
  if (!result || typeof result !== 'object') {
    return null
  }

  const change = Reflect.get(result, 'change')
  if (!change || typeof change !== 'object') {
    return null
  }

  const changeId = Reflect.get(change, 'changeId')
  const path = Reflect.get(change, 'path')
  const created = Reflect.get(change, 'created')

  if (typeof changeId !== 'string' || typeof path !== 'string' || typeof created !== 'boolean') {
    return null
  }

  return {
    changeId,
    path,
    created,
  }
}

function readString(result: unknown, key: string): string | null {
  if (!result || typeof result !== 'object') {
    return null
  }

  const value = Reflect.get(result, key)
  return typeof value === 'string' ? value : null
}

function readNumber(result: unknown, key: string): number | null {
  if (!result || typeof result !== 'object') {
    return null
  }

  const value = Reflect.get(result, key)
  return typeof value === 'number' ? value : null
}

const FileChangeToolRender = memo(
  ({
    block,
    compact = false,
    sessionId,
  }: {
    block: ToolCallBlock
    compact?: boolean
    sessionId?: string
  }): React.ReactElement => {
    const { t } = useI18n()
    const message = useGlobalMessage()
    const [open, setOpen] = useState(!compact)
    const [preview, setPreview] = useState<SystemFileChangePreviewResult | null>(null)
    const [rolledBackState, setRolledBackState] = useState<boolean | null>(null)
    const [previewLoadFailed, setPreviewLoadFailed] = useState(false)
    const [isLoading, setIsLoading] = useState(false)
    const [isTogglingChange, setIsTogglingChange] = useState(false)
    const previewRequestedRef = useRef(false)
    const change = readChangeDescriptor(block.result)
    const canPreview = !!sessionId && !!change?.changeId
    const path = change?.path ?? readString(block.result, 'path') ?? t('chat.fileChangeUnknownFile')
    const replacements = readNumber(block.result, 'replacements')
    const operations = readNumber(block.result, 'operations')
    const diffSummary = useMemo(() => {
      if (!preview) {
        return null
      }

      return buildFileDiffSummary(preview.beforeContent, preview.afterContent)
    }, [preview])
    const isRolledBack = rolledBackState ?? preview?.rolledBack ?? false
    const summaryContent =
      diffSummary && (diffSummary.added > 0 || diffSummary.removed > 0) ? (
        <>
          {diffSummary.added > 0 && (
            <span className={cx('summaryBadge', 'summaryBadgeAdded')}>
              {t('chat.fileChangeAddedCount', { count: diffSummary.added })}
            </span>
          )}
          {diffSummary.removed > 0 && (
            <span className={cx('summaryBadge', 'summaryBadgeRemoved')}>
              {t('chat.fileChangeRemovedCount', { count: diffSummary.removed })}
            </span>
          )}
        </>
      ) : replacements ? (
        <span className={styles.summaryText}>
          {t('chat.fileChangeReplacementCount', { count: replacements })}
        </span>
      ) : operations ? (
        <span className={styles.summaryText}>
          {t('chat.fileChangeOperationCount', { count: operations })}
        </span>
      ) : null
    const summaryText = diffSummary
      ? t('chat.fileChangeSummary', {
          added: diffSummary.added,
          removed: diffSummary.removed,
        })
      : replacements
        ? t('chat.fileChangeReplacementCount', { count: replacements })
        : operations
          ? t('chat.fileChangeOperationCount', { count: operations })
          : null
    const detailMessage = block.error
      ? block.error
      : previewLoadFailed
        ? t('chat.fileChangePreviewUnavailable')
        : !isLoading && !diffSummary && !summaryText && !canPreview
          ? t('chat.fileChangeReady')
          : null
    const tone = block.error ? 'error' : isRolledBack ? 'warning' : 'success'

    useEffect(() => {
      previewRequestedRef.current = false
      setPreview(null)
      setRolledBackState(null)
      setPreviewLoadFailed(false)
    }, [change?.changeId, sessionId])

    useEffect(() => {
      if (!open) {
        return
      }

      void requestPreview()
    }, [open])

    async function loadPreview(): Promise<void> {
      if (!sessionId || !change?.changeId) {
        return
      }

      setIsLoading(true)
      setPreviewLoadFailed(false)

      try {
        const result = await window.api.getFileChangePreview(sessionId, change.changeId)
        const nextPreview = Result.unwrap(result)
        setPreview(nextPreview)
        setRolledBackState(nextPreview.rolledBack)
      } catch (error) {
        setPreviewLoadFailed(true)
        showNotice(t('chat.fileChangePreviewErrorTitle'), error)
      } finally {
        setIsLoading(false)
      }
    }

    async function requestPreview(): Promise<void> {
      if (
        previewRequestedRef.current ||
        preview ||
        isLoading ||
        previewLoadFailed ||
        !sessionId ||
        !change?.changeId
      ) {
        return
      }

      previewRequestedRef.current = true
      await loadPreview()
    }

    async function handleOpenFile(): Promise<void> {
      if (!sessionId) {
        return
      }

      try {
        Result.unwrap(await window.api.openPath(sessionId, path))
      } catch (error) {
        showNotice(t('chat.fileChangeOpenErrorTitle'), error)
      }
    }

    async function handleToggleChange(): Promise<void> {
      if (!sessionId || !change?.changeId) {
        return
      }

      setIsTogglingChange(true)

      try {
        const result = isRolledBack
          ? Result.unwrap(await window.api.restoreFileChange(sessionId, change.changeId))
          : Result.unwrap(await window.api.rollbackFileChange(sessionId, change.changeId))
        setRolledBackState(result.rolledBack)
        setPreview((current) => (current ? { ...current, rolledBack: result.rolledBack } : current))
      } catch (error) {
        showNotice(
          isRolledBack ? t('chat.fileChangeRestoreErrorTitle') : t('chat.fileChangeUndoErrorTitle'),
          error
        )
      } finally {
        setIsTogglingChange(false)
      }
    }

    function showNotice(title: string, error: unknown): void {
      const appError = AppError.from(error)
      const description = getErrorMessage(appError, t('chat.fileChangeErrorFallback'))
      const tone =
        appError.code === 'VALIDATION' || appError.code === 'NOT_FOUND' ? 'warning' : 'error'

      message.open({
        title,
        description,
        tone,
      })
    }

    function handleHeaderActionClick(
      event: React.MouseEvent<HTMLButtonElement>,
      action: () => void
    ): void {
      event.preventDefault()
      event.stopPropagation()
      action()
    }

    function handleDisclosureOpenChange(nextOpen: boolean): void {
      setOpen(nextOpen)

      if (nextOpen) {
        void requestPreview()
      }
    }

    return (
      <>
        <ToolDisclosureCard
          statusTone={tone}
          defaultOpen={!compact}
          open={open}
          onOpenChange={handleDisclosureOpenChange}
          statusIcon={
            block.error ? (
              <WarningCircleIcon size={14} weight="fill" />
            ) : isRolledBack ? (
              <ArrowClockwiseIcon size={14} weight="bold" />
            ) : (
              <CheckCircleIcon size={14} weight="fill" />
            )
          }
          leadingIcon={<CodeIcon size={12} className={styles.fileIcon} />}
          title={t('chat.fileChange')}
          meta={
            <>
              <span className={cx('stateBadge', isRolledBack && 'stateBadgeRolledBack')}>
                {isRolledBack
                  ? t('chat.fileChangeRolledBack')
                  : change?.created
                    ? t('chat.fileChangeCreated')
                    : t('chat.fileChangeModified')}
              </span>
              {!!summaryContent && (
                <Inline className={styles.summaryBadges} gap="xs">
                  {summaryContent}
                </Inline>
              )}
              <Inline className={styles.headerActions} gap="xs">
                <IconButton
                  label={t('chat.fileChangeOpen')}
                  size="icon-sm"
                  className={styles.actionIconButton}
                  disabled={!sessionId}
                  onClick={(event) =>
                    handleHeaderActionClick(event, () => {
                      void handleOpenFile()
                    })
                  }
                >
                  <ArrowSquareOutIcon size={14} />
                </IconButton>
                <IconButton
                  label={isRolledBack ? t('chat.fileChangeRestore') : t('chat.fileChangeUndo')}
                  size="icon-sm"
                  className={styles.actionIconButton}
                  disabled={
                    !sessionId ||
                    !change?.changeId ||
                    isLoading ||
                    isTogglingChange ||
                    previewLoadFailed
                  }
                  onClick={(event) =>
                    handleHeaderActionClick(event, () => {
                      void handleToggleChange()
                    })
                  }
                >
                  {isTogglingChange ? (
                    <SpinnerGapIcon size={14} className={styles.spinIcon} />
                  ) : isRolledBack ? (
                    <ArrowClockwiseIcon size={14} />
                  ) : (
                    <ArrowCounterClockwiseIcon size={14} />
                  )}
                </IconButton>
              </Inline>
            </>
          }
          subtitle={
            <p className={styles.filePath} title={path}>
              {path}
            </p>
          }
        >
          <Stack className={styles.body} gap="sm">
            {!!detailMessage && (
              <div className={cx('feedbackCard', block.error && 'feedbackError')}>
                {block.error ? <WarningCircleIcon size={14} weight="fill" /> : null}
                <span>{detailMessage}</span>
              </div>
            )}

            {isLoading && (
              <div className={styles.feedbackCard}>
                <SpinnerGapIcon size={14} className={styles.spinIcon} />
                <span>{t('chat.fileChangeLoading')}</span>
              </div>
            )}

            {diffSummary && !isLoading && !block.error && (
              <div className={styles.diffTable}>
                {diffSummary.rows.map((row, index) =>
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
                      <span className={styles.lineNumber}>{row.oldLineNumber ?? ''}</span>
                      <span className={styles.lineNumber}>{row.newLineNumber ?? ''}</span>
                      <span className={styles.diffMarker}>
                        {row.kind === 'add' ? '+' : row.kind === 'remove' ? '-' : ' '}
                      </span>
                      <span className={styles.diffText}>{row.text || ' '}</span>
                    </div>
                  )
                )}
              </div>
            )}
          </Stack>
        </ToolDisclosureCard>
      </>
    )
  }
)

FileChangeToolRender.displayName = 'FileChangeToolRender'

FileChangeToolNames.forEach((toolName) => {
  ToolRenderRegistry.register(toolName, FileChangeToolRender)
})

function getErrorMessage(error: unknown, fallback = ''): string {
  if (typeof error === 'object' && error !== null && 'message' in error) {
    const message = Reflect.get(error, 'message')
    if (typeof message === 'string' && message.trim().length > 0) {
      return message
    }
  }

  return fallback
}

export { FileChangeToolRender }
