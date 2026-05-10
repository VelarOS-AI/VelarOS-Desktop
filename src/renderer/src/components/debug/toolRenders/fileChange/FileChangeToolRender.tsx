import React, { memo, useCallback, useEffect, useMemo, useState } from 'react'
import { CodeIcon, SpinnerGapIcon } from '@phosphor-icons/react'
import { FileChangeToolNames } from '@shared/constants/toolRendering'
import { Result } from '@shared/result'
import type {
  SystemFileChangePreviewResult,
  ToolCallBlock,
  WorkspaceFileChangeDescriptor,
} from '@shared/types'
import {
  FileChangeSummaryList,
  type FileChangeSummaryListEntry,
} from '@/components/chat/conversation/files/FileChangeSummaryList'
import { CompactToolRow } from '@/components/ui'
import { useGlobalMessage } from '@/contexts/GlobalMessageContext'
import { useI18n } from '@/i18n'
import { buildFileDiffSummary } from '@/utils/workspace/fileChangeDiff.utils'
import { getToolDisplayName, getToolStatusLabel } from '@/utils/tool/toolCallSummary.utils'
import { ToolRenderRegistry } from '@/utils/tool/ToolRenderRegistry'
import styles from '@/styles/components/debug/toolRenders/fileChange/FileChangeToolRender.module.css'

function readChangeDescriptor(result: unknown): WorkspaceFileChangeDescriptor | null {
  const source =
    result && typeof result === 'object' && Reflect.has(result, 'change')
      ? Reflect.get(result, 'change')
      : result

  if (!source || typeof source !== 'object') {
    return null
  }

  const changeId = Reflect.get(source, 'changeId')
  const path = Reflect.get(source, 'path')
  const created = Reflect.get(source, 'created')

  if (typeof changeId !== 'string' || typeof path !== 'string' || typeof created !== 'boolean') {
    return null
  }

  const added = Reflect.get(source, 'added')
  const removed = Reflect.get(source, 'removed')

  return {
    changeId,
    path,
    created,
    added: typeof added === 'number' ? added : 0,
    removed: typeof removed === 'number' ? removed : 0,
  }
}

function readString(result: unknown, key: string): string | null {
  if (!result || typeof result !== 'object') {
    return null
  }

  const value = Reflect.get(result, key)
  return typeof value === 'string' && !value.trim().isBlank ? value : null
}

function readBoolean(result: unknown, key: string): boolean | null {
  if (!result || typeof result !== 'object') {
    return null
  }

  const value = Reflect.get(result, key)
  return typeof value === 'boolean' ? value : null
}

function getErrorMessage(error: unknown, fallback = ''): string {
  if (typeof error === 'string' && error.trim().length > 0) {
    return error
  }

  if (typeof error === 'object' && error !== null && 'message' in error) {
    const message = Reflect.get(error, 'message')
    if (typeof message === 'string' && message.trim().length > 0) {
      return message
    }
  }

  return fallback
}

const FileChangeToolRender = memo(
  ({
    block,
    sessionId,
    formatPathForDisplay,
  }: {
    block: ToolCallBlock
    compact?: boolean
    sessionId?: string
    formatPathForDisplay?: (path: string) => string
  }): React.ReactElement => {
    const { locale, t } = useI18n()
    const globalMessage = useGlobalMessage()
    const change = readChangeDescriptor(block.result)
    const path =
      change?.path ??
      readString(block.result, 'path') ??
      readString(block.args, 'path') ??
      t('chat.fileChangeUnknownFile')
    const changed = readBoolean(block.result, 'changed')
    const [preview, setPreview] = useState<SystemFileChangePreviewResult | null>(null)
    const [isLoadingPreview, setIsLoadingPreview] = useState(false)
    const [expandedKeys, setExpandedKeys] = useState<ReadonlySet<string>>(() => new Set())
    const [isTogglingChange, setIsTogglingChange] = useState(false)
    const entryKey = change?.changeId ?? path
    const diffSummary = useMemo(
      () => (preview ? buildFileDiffSummary(preview.beforeContent, preview.afterContent) : null),
      [preview]
    )
    const entry = useMemo<FileChangeSummaryListEntry>(
      () => ({
        key: entryKey,
        path,
        added: diffSummary?.added ?? 0,
        removed: diffSummary?.removed ?? 0,
        diffSummaries: diffSummary ? [diffSummary] : [],
        changeIds: change?.changeId ? [change.changeId] : [],
        disabled: !diffSummary,
        rolledBack: preview?.rolledBack ?? false,
        isToggling: isTogglingChange,
        addedLabel: isLoadingPreview && change?.changeId && !diffSummary ? '+...' : undefined,
        removedLabel: isLoadingPreview && change?.changeId && !diffSummary ? '-...' : undefined,
      }),
      [
        change?.changeId,
        diffSummary,
        entryKey,
        isLoadingPreview,
        isTogglingChange,
        path,
        preview?.rolledBack,
      ]
    )
    const tone = block.error
      ? 'error'
      : changed === false || (diffSummary && diffSummary.added === 0 && diffSummary.removed === 0)
        ? 'neutral'
        : preview?.rolledBack
          ? 'warning'
          : 'success'
    const detail = block.error
      ? getErrorMessage(block.error, t('chat.fileChangeErrorFallback'))
      : formatPathForDisplay
        ? formatPathForDisplay(path)
        : path

    const loadPreview = useCallback(async (): Promise<void> => {
      if (!sessionId || !change?.changeId) {
        setPreview(null)
        setIsLoadingPreview(false)
        return
      }

      setIsLoadingPreview(true)

      try {
        setPreview(Result.unwrap(await window.api.getFileChangePreview(sessionId, change.changeId)))
      } catch {
        setPreview(null)
      } finally {
        setIsLoadingPreview(false)
      }
    }, [change?.changeId, sessionId])

    useEffect(() => {
      setExpandedKeys(new Set())
      void loadPreview()
    }, [loadPreview])

    async function handleOpenEntry(entryToOpen: FileChangeSummaryListEntry): Promise<void> {
      if (!sessionId) {
        return
      }

      try {
        Result.unwrap(await window.api.openPath(sessionId, entryToOpen.path))
      } catch (error) {
        globalMessage.open({
          title: t('chat.fileChangeOpenErrorTitle'),
          description: getErrorMessage(error, t('chat.fileChangeErrorFallback')),
          tone: 'error',
        })
      }
    }

    async function handleToggleEntryChanges(entryToToggle: FileChangeSummaryListEntry): Promise<void> {
      if (!sessionId || !entryToToggle.changeIds?.length || isTogglingChange) {
        return
      }

      setIsTogglingChange(true)

      try {
        const changeId = entryToToggle.changeIds[0]
        if (entryToToggle.rolledBack) {
          Result.unwrap(await window.api.restoreFileChange(sessionId, changeId))
        } else {
          Result.unwrap(await window.api.rollbackFileChange(sessionId, changeId))
        }
      } catch (error) {
        globalMessage.open({
          title: entryToToggle.rolledBack
            ? t('chat.fileChangeRestoreErrorTitle')
            : t('chat.fileChangeUndoErrorTitle'),
          description: getErrorMessage(error, t('chat.fileChangeErrorFallback')),
          tone: 'error',
        })
      } finally {
        await loadPreview()
        setIsTogglingChange(false)
      }
    }

    if (block.error) {
      return (
        <CompactToolRow
          tone="error"
          icon={<CodeIcon size={12} />}
          label={getToolDisplayName(block.toolName, locale)}
          detail={detail}
          detailTitle={detail}
          count={getToolStatusLabel(block, locale)}
        />
      )
    }

    return (
      <div className={styles.singleFileChangeList}>
        {isLoadingPreview && !preview && (
          <div className={styles.singleFileChangeLoading}>
            <SpinnerGapIcon size={13} className={styles.spinIcon} />
            <span>{t('chat.fileChangeLoading')}</span>
          </div>
        )}
        <FileChangeSummaryList
          entries={[entry]}
          expandedKeys={expandedKeys}
          formatPathForDisplay={formatPathForDisplay}
          onOpenEntry={(entryToOpen) => {
            void handleOpenEntry(entryToOpen)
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
          onToggleEntryChanges={(entryToToggle) => {
            void handleToggleEntryChanges(entryToToggle)
          }}
        />
      </div>
    )
  }
)

FileChangeToolRender.displayName = 'FileChangeToolRender'

FileChangeToolNames.forEach((toolName) => {
  ToolRenderRegistry.register(toolName, FileChangeToolRender)
})

export { FileChangeToolRender }
