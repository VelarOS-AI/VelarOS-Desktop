import React, { memo, useCallback, useEffect, useMemo, useState } from 'react'
import { CodeIcon, SpinnerGapIcon } from '@phosphor-icons/react'
import { FileChangeToolNames } from '@shared/constants/toolRendering'
import { Result } from '@shared/result'
import type {
  SystemFileChangePreviewResult,
  ToolCallBlock,
  WorkspaceFileChangeDescriptor,
} from '@shared/types'
import { Text } from '@velaros/ui-foundation'
import { useStableGlobalMessageTranslate } from '@hooks/generic'
import {
  FileChangeSummaryList,
  type FileChangeSummaryListEntry,
} from '@components/chat/conversation/files/FileChangeSummaryList'
import { CompactToolRow } from '@velaros/ui-velar'
import { buildFileDiffSummary } from '@utils/workspace/fileChangeDiff.utils'
import { getToolDisplayName, getToolStatusLabel } from '@utils/tool/toolCallSummary.utils'
import { ToolRenderRegistry } from '@utils/tool/ToolRenderRegistry'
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

// @velaros/workspace kernel tool results expose { transactionId, changedFiles, patches[] }
// instead of the legacy { changeId, path, created } descriptor. Treat the transactionId as
// the changeId and pick a representative path from changedFiles/patches.
function readKernelTransactionDescriptor(
  result: unknown
): WorkspaceFileChangeDescriptor | null {
  if (!result || typeof result !== 'object') {
    return null
  }

  const transactionId = Reflect.get(result, 'transactionId')
  if (typeof transactionId !== 'string' || transactionId.trim().isBlank) {
    return null
  }

  const changedFiles = Reflect.get(result, 'changedFiles')
  const firstFromChanged = Array.isArray(changedFiles)
    ? changedFiles.find((entry): entry is string => typeof entry === 'string')
    : undefined

  const patches = Reflect.get(result, 'patches')
  const firstPatch = Array.isArray(patches)
    ? patches.find((entry): entry is Record<string, unknown> => !!entry && typeof entry === 'object')
    : undefined
  const firstFromPatches =
    firstPatch && typeof firstPatch.path === 'string' ? firstPatch.path : undefined

  const path = firstFromChanged ?? firstFromPatches
  if (!path) {
    return null
  }

  const newRevisions = Reflect.get(result, 'newRevisions')
  const isDeleted =
    newRevisions &&
    typeof newRevisions === 'object' &&
    Reflect.get(newRevisions as Record<string, unknown>, path) === 'deleted'

  const oldRevisions = Reflect.get(result, 'oldRevisions')
  const hadNoOldRevision =
    oldRevisions &&
    typeof oldRevisions === 'object' &&
    Reflect.get(oldRevisions as Record<string, unknown>, path) === undefined
  const created = !isDeleted && hadNoOldRevision === true

  return {
    changeId: transactionId,
    path,
    created,
    added: 0,
    removed: 0,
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
    const { locale, t, messageLatest: globalMessageLatest, tLatest } =
      useStableGlobalMessageTranslate()
    const change =
      readChangeDescriptor(block.result) ?? readKernelTransactionDescriptor(block.result)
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
        globalMessageLatest.current.open({
          title: tLatest.current('chat.fileChangeOpenErrorTitle'),
          description: getErrorMessage(error, tLatest.current('chat.fileChangeErrorFallback')),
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
        globalMessageLatest.current.open({
          title: entryToToggle.rolledBack
            ? tLatest.current('chat.fileChangeRestoreErrorTitle')
            : tLatest.current('chat.fileChangeUndoErrorTitle'),
          description: getErrorMessage(error, tLatest.current('chat.fileChangeErrorFallback')),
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
            <Text>{t('chat.fileChangeLoading')}</Text>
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
