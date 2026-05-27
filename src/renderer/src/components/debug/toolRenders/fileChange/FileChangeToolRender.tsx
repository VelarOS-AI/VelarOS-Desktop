import React, { memo, useCallback, useEffect, useMemo, useState } from 'react'
import { FloppyDiskIcon, NotePencilIcon, SpinnerGapIcon } from '@phosphor-icons/react'
import { asRecord, readStringPreserveOuterWhitespace } from '@utils'

import { Text } from '@velaros/ui-foundation'
import { CompactToolRow } from '@velaros/ui-velar'

import { Result } from '@shared/result'
import type {
  SystemFileChangePreviewResult,
  ToolCallBlock,
  WorkspaceFileChangeDescriptor,
} from '@shared/types'
import {
  FileChangeSummaryList,
  type FileChangeSummaryListEntry,
} from '@components/chat/conversation/files/FileChangeSummaryList'
import { useStableGlobalMessageTranslate } from '@hooks/useStableMessaging'
import { getToolDisplayName, getToolStatusLabel } from '@utils/tool/toolCallSummary.utils'
import { buildFileDiffSummary } from '@utils/workspace/fileChangeDiff.utils'
import { rendererIpc } from '@/ipc'

import { WorkspacePrepareEditRender } from './BatchEditToolRender'

import styles from '@/styles/components/debug/toolRenders/fileChange/FileChangeToolRender.module.css'

const log = Log.tag('file-change-tool-render')

interface FileChangeToolRenderProps {
  block: ToolCallBlock
  compact?: boolean
  sessionId?: string
  formatPathForDisplay?: (path: string) => string
}

const WORKSPACE_APPLY_EDIT_TOOL_NAME = 'velaros_workspace_apply_edit'
const WORKSPACE_COMMIT_EDIT_TOOL_NAME = 'velaros_workspace_commit_edit'
const WORKSPACE_PREPARE_EDIT_TOOL_NAME = 'velaros_workspace_prepare_edit'

type CompactToolTone = NonNullable<React.ComponentProps<typeof CompactToolRow>['tone']>

function readChangeDescriptor(result: unknown): Nullable<WorkspaceFileChangeDescriptor> {
  const source =
    result && isObject(result) && Reflect.has(result, 'change')
      ? Reflect.get(result, 'change')
      : result

  if (!isPresent(source) || !isObject(source)) {
    return null
  }

  const changeId = Reflect.get(source, 'changeId')
  const path = Reflect.get(source, 'path')
  const created = Reflect.get(source, 'created')

  if (!isString(changeId) || !isString(path) || !isBoolean(created)) {
    return null
  }

  const added = Reflect.get(source, 'added')
  const removed = Reflect.get(source, 'removed')

  return {
    changeId,
    path,
    created,
    added: isNumber(added) ? added : 0,
    removed: isNumber(removed) ? removed : 0,
  }
}

// @velaros/workspace kernel tool results expose { transactionId, changedFiles, patches[] }
// instead of the legacy { changeId, path, created } descriptor. Treat the transactionId as
// the changeId and pick a representative path from changedFiles/patches.
function readKernelTransactionDescriptor(result: unknown): Nullable<WorkspaceFileChangeDescriptor> {
  if (!result || !isObject(result)) {
    return null
  }

  const transactionId = Reflect.get(result, 'transactionId')
  if (!isString(transactionId) || transactionId.trim().isBlank) {
    return null
  }

  const changedFiles = Reflect.get(result, 'changedFiles')
  const firstFromChanged = optionalWhenLazy(isArray(changedFiles), () =>
    (changedFiles as unknown[]).find((entry): entry is string => isString(entry))
  ) as string | undefined
  const patches = Reflect.get(result, 'patches')
  const firstPatch = optionalWhenLazy(isArray(patches), () =>
    (patches as unknown[]).find(
      (entry): entry is Record<string, unknown> => !!entry && isObject(entry)
    )
  ) as Record<string, unknown> | undefined
  const firstFromPatches = optionalWhenLazy(firstPatch && isString(firstPatch.path), () =>
    firstPatch!.path as string
  )

  const path: string | undefined = firstFromChanged ?? firstFromPatches
  if (!path) {
    return null
  }

  const newRevisions = Reflect.get(result, 'newRevisions')
  const isDeleted =
    newRevisions &&
    isObject(newRevisions) &&
    Reflect.get(newRevisions as Record<string, unknown>, path) === 'deleted'

  const oldRevisions = Reflect.get(result, 'oldRevisions')
  const hadNoOldRevision =
    oldRevisions &&
    isObject(oldRevisions) &&
    !isPresent(Reflect.get(oldRevisions as Record<string, unknown>, path))
  const created = !isDeleted && isTrue(hadNoOldRevision)

  return {
    changeId: transactionId,
    path,
    created,
    added: 0,
    removed: 0,
  }
}

function getErrorMessage(error: unknown, fallback = ''): string {
  if (isNonBlankString(error)) {
    return error
  }

  if (isObject(error) && isPresent(error) && 'message' in error) {
    const message = Reflect.get(error, 'message')
    if (isNonBlankString(message)) {
      return message
    }
  }

  return fallback
}

function isZhLocale(locale: string): boolean {
  return locale.toLowerCase().startsWith('zh')
}

function joinSummaryParts(parts: Array<Nullable<string>>): string {
  return parts.filter((part): part is string => isNonBlankString(part)).join(' · ')
}

function collectStringArray(value: unknown): string[] {
  return isArray(value) ? value.filter((entry): entry is string => isNonBlankString(entry)) : []
}

function uniqueStrings(values: string[]): string[] {
  return [...new Set(values)]
}

function collectPatchPaths(result: Nullable<Record<string, unknown>>): string[] {
  if (!isArray(result?.patches)) {
    return []
  }

  return result.patches.flatMap((patch) => {
    if (!patch || !isObject(patch)) {
      return []
    }
    const path = Reflect.get(patch, 'path')
    return isNonBlankString(path) ? [path] : []
  })
}

function collectAdvisoryPaths(result: Nullable<Record<string, unknown>>): string[] {
  if (!isArray(result?.advisories)) {
    return []
  }

  return result.advisories.flatMap((advisory) => {
    if (!advisory || !isObject(advisory)) {
      return []
    }
    return collectStringArray(Reflect.get(advisory, 'paths'))
  })
}

function collectRevisionPaths(result: Nullable<Record<string, unknown>>): string[] {
  const newRevisions = asRecord(result?.newRevisions)
  return newRevisions ? Object.keys(newRevisions).filter((path) => isNonBlankString(path)) : []
}

function getTransactionId(
  result: Nullable<Record<string, unknown>>,
  args: Nullable<Record<string, unknown>>
): Nullable<string> {
  const resultTransactionId = result?.transactionId
  if (isNonBlankString(resultTransactionId)) {
    return resultTransactionId
  }
  const argsTransactionId = args?.transactionId
  return isNonBlankString(argsTransactionId) ? argsTransactionId : null
}

function isWorkspaceApplyPreflight(result: Nullable<Record<string, unknown>>): boolean {
  return (
    isTrue(result?.blocked) ||
    (isString(result?.status) && result?.status === 'needs_model_confirmation')
  )
}

function isWorkspaceApplyRejected(result: Nullable<Record<string, unknown>>): boolean {
  return isTrue(result?.skipped) || isFalse(result?.approved)
}

function getWorkspaceApplyStatusText(
  block: ToolCallBlock,
  result: Nullable<Record<string, unknown>>,
  locale: string
): string {
  const zh = isZhLocale(locale)
  if (block.error) {
    return zh ? '应用失败' : 'Failed'
  }
  if (block.isRunning) {
    return zh ? '正在应用' : 'Applying'
  }
  if (isWorkspaceApplyRejected(result)) {
    return zh ? '已拒绝' : 'Rejected'
  }
  if (isWorkspaceApplyPreflight(result)) {
    return zh ? '待确认' : 'Pending confirmation'
  }
  if (result?.status === 'needs_model_review') {
    return zh ? '待模型审核' : 'Needs review'
  }
  if (result?.status === 'validation_failed') {
    return zh ? '校验失败' : 'Validation failed'
  }
  if (result?.status === 'validated') {
    return zh ? '已校验' : 'Validated'
  }
  if (isFalse(result?.changed)) {
    return zh ? '无变化' : 'No changes'
  }
  return zh ? '已写入' : 'Applied'
}

function getWorkspaceApplyTone(
  block: ToolCallBlock,
  result: Nullable<Record<string, unknown>>
): CompactToolTone {
  if (block.error) {
    return 'error'
  }
  if (result?.status === 'validation_failed') {
    return 'error'
  }
  if (result?.status === 'needs_model_review') {
    return 'neutral'
  }
  if (isWorkspaceApplyRejected(result) || isFalse(result?.changed)) {
    return 'neutral'
  }
  if (block.isRunning || isWorkspaceApplyPreflight(result)) {
    return 'running'
  }
  return 'success'
}

function collectWorkspaceApplyPaths(result: Nullable<Record<string, unknown>>): string[] {
  return uniqueStrings([
    ...collectStringArray(result?.changedFiles),
    ...collectRevisionPaths(result),
    ...collectPatchPaths(result),
    ...collectAdvisoryPaths(result),
  ])
}

function buildTargetLabel(
  paths: string[],
  fallback: string,
  formatPathForDisplay?: (path: string) => string
): { label: string; title: string } {
  if (paths.isEmpty) {
    return { label: fallback, title: fallback }
  }

  const displayPaths = paths.map((path) =>
    formatPathForDisplay ? formatPathForDisplay(path) : path
  )
  const firstPath = displayPaths[0] ?? ''
  const label = displayPaths.length === 1 ? firstPath : `${firstPath} +${displayPaths.length - 1}`
  return {
    label,
    title: displayPaths.join('\n'),
  }
}

const WorkspaceApplyEditRow = memo(
  ({ block, formatPathForDisplay }: FileChangeToolRenderProps): React.ReactElement => {
    const { locale, t } = useStableGlobalMessageTranslate()
    const result = asRecord(block.result)
    const args = asRecord(block.args)
    const displayName = getToolDisplayName(block.toolName, locale)
    const transactionId = getTransactionId(result, args)
    const changedFiles = collectWorkspaceApplyPaths(result)
    const fallbackTarget = transactionId ? `tx: ${transactionId}` : t('chat.fileChangeUnknownFile')
    const target = buildTargetLabel(changedFiles, fallbackTarget, formatPathForDisplay)
    const statusText = getWorkspaceApplyStatusText(block, result, locale)
    const statusLabel = getToolStatusLabel(block, locale)
    const errorMessage = block.error
      ? getErrorMessage(block.error, t('chat.fileChangeErrorFallback'))
      : null
    const tone = getWorkspaceApplyTone(block, result)

    return (
      <CompactToolRow
        tone={tone}
        icon={
          block.isRunning ? (
            <SpinnerGapIcon size={12} className={styles.spinIcon} />
          ) : (
            <FloppyDiskIcon size={12} />
          )
        }
        label={displayName}
        detail={target.label}
        detailTitle={errorMessage ? joinSummaryParts([errorMessage, target.title]) : target.title}
        count={statusLabel ?? statusText}
        countTitle={joinSummaryParts([
          errorMessage,
          statusText,
          statusLabel,
          transactionId ? `tx: ${transactionId}` : null,
        ])}
      />
    )
  }
)

WorkspaceApplyEditRow.displayName = 'WorkspaceApplyEditRow'

const SingleFileChangeToolRender = memo(
  ({ block, sessionId, formatPathForDisplay }: FileChangeToolRenderProps): React.ReactElement => {
    const {
      locale,
      t,
      messageLatest: globalMessageLatest,
      tLatest,
    } = useStableGlobalMessageTranslate()
    const change =
      readChangeDescriptor(block.result) ?? readKernelTransactionDescriptor(block.result)
    const path =
      change?.path ??
      readStringPreserveOuterWhitespace(asRecord(block.result), 'path') ??
      readStringPreserveOuterWhitespace(asRecord(block.args), 'path') ??
      t('chat.fileChangeUnknownFile')
    const [preview, setPreview] = useState<Nullable<SystemFileChangePreviewResult>>(null)
    const [isLoadingPreview, setIsLoadingPreview] = useState(false)
    const [expandedKeys, setExpandedKeys] = useState<ReadonlySet<string>>(() => new Set())
    const [isTogglingChange, setIsTogglingChange] = useState(false)
    const entryKey = change?.changeId ?? path
    const diffSummary = useMemo(
      () => (preview ? buildFileDiffSummary(preview.beforeContent, preview.afterContent) : null),
      [preview]
    )
    const entry: FileChangeSummaryListEntry = {
      key: entryKey,
      path,
      added: diffSummary?.added ?? 0,
      removed: diffSummary?.removed ?? 0,
      diffSummaries: diffSummary ? [diffSummary] : [],
      changeIds: change?.changeId ? [change.changeId] : [],
      disabled: !diffSummary,
      rolledBack: !!preview?.rolledBack,
      isToggling: isTogglingChange,
      addedLabel: optionalWhenLazy((isLoadingPreview && change?.changeId && !diffSummary), () => '+...'),
      removedLabel: optionalWhenLazy((isLoadingPreview && change?.changeId && !diffSummary), () => '-...'),
    }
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
        setPreview(
          Result.unwrap(
            await rendererIpc.workspace.getFileChangePreview(sessionId, change.changeId)
          )
        )
      } catch (error) {
        log.debug('加载文件变更预览失败，隐藏该预览', {
          sessionId,
          changeId: change.changeId,
          error: String(error),
        })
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
        Result.unwrap(await rendererIpc.workspace.openPath(sessionId, entryToOpen.path))
      } catch (error) {
        globalMessageLatest.current.open({
          title: tLatest.current('chat.fileChangeOpenErrorTitle'),
          description: getErrorMessage(error, tLatest.current('chat.fileChangeErrorFallback')),
          tone: 'error',
        })
      }
    }

    async function handleToggleEntryChanges(
      entryToToggle: FileChangeSummaryListEntry
    ): Promise<void> {
      if (
        !sessionId ||
        !entryToToggle.changeIds ||
        entryToToggle.changeIds.isEmpty ||
        isTogglingChange
      ) {
        return
      }

      setIsTogglingChange(true)

      try {
        const changeId = entryToToggle.changeIds[0]
        if (entryToToggle.rolledBack) {
          Result.unwrap(await rendererIpc.workspace.restoreFileChange(sessionId, changeId))
        } else {
          Result.unwrap(await rendererIpc.workspace.rollbackFileChange(sessionId, changeId))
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
          icon={<NotePencilIcon size={12} />}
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

SingleFileChangeToolRender.displayName = 'SingleFileChangeToolRender'

const FileChangeToolRender = memo((props: FileChangeToolRenderProps): React.ReactElement => {
  if (
    props.block.toolName === WORKSPACE_APPLY_EDIT_TOOL_NAME ||
    props.block.toolName === WORKSPACE_COMMIT_EDIT_TOOL_NAME
  ) {
    return <WorkspaceEditToolRender {...props} />
  }

  return <SingleFileChangeToolRender {...props} />
})

FileChangeToolRender.displayName = 'FileChangeToolRender'

const WorkspaceEditToolRender = memo((props: FileChangeToolRenderProps): React.ReactElement => {
  if (props.block.toolName === WORKSPACE_PREPARE_EDIT_TOOL_NAME) {
    return <WorkspacePrepareEditRender {...props} />
  }

  return <WorkspaceApplyEditRow {...props} />
})

WorkspaceEditToolRender.displayName = 'WorkspaceEditToolRender'

export { FileChangeToolRender, WorkspaceEditToolRender }
