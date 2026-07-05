import React, { memo, useCallback, useEffect, useMemo, useState } from 'react'
import { NotePencilIcon, SpinnerGapIcon } from '@phosphor-icons/react'
import { asRecord, readFirstString, readStringPreserveOuterWhitespace } from '@utils'

import { Result } from '@velaros/core/result'
import type {
  SystemFileChangePreviewResult,
  ToolCallBlock,
  WorkspaceFileChangeDescriptor,
} from '@velaros/core/types'
import { Text } from '@velaros/ui/primitives/display/Text'
import { CompactToolRow } from '@velaros/ui/product/layout/CompactToolRow'

import {
  FileChangeSummaryList,
  type FileChangeSummaryListEntry,
} from '@components/chat/conversation/files/FileChangeSummaryList'
import { useChatToolRenderCapabilities } from '@hooks/chat/toolRender/chatToolRenderCapabilitiesContext'
import { useStableGlobalMessageTranslate } from '@hooks/useStableMessaging'
import { buildInlineWriteFileChangePreview } from '@utils/chat/messageFileChangeSummary.utils'
import { toolLeadingPhosphorIconForTool } from '@utils/tool/toolLeadingPhosphorIcon'
import { getToolDisplayName, getToolStatusLabel } from '@utils/tool/toolCallSummary.utils'
import { buildFileDiffSummary } from '@utils/workspace/fileChangeDiff.utils'

import { WorkspacePrepareEditRender } from './BatchEditToolRender'

import styles from '@/styles/components/debug/toolRenders/fileChange/FileChangeToolRender.module.css'

const log = Log.tag('file-change-tool-render')

interface FileChangeToolRenderProps {
  block: ToolCallBlock
  compact?: boolean
  sessionId?: string
  formatPathForDisplay?: (path: string) => string
}

const WORKSPACE_APPLY_EDIT_TOOL_NAME = 'ws_apply_edit'
const WORKSPACE_COMMIT_EDIT_TOOL_NAME = 'ws_commit_edit'
const WORKSPACE_PREPARE_EDIT_TOOL_NAME = 'ws_prepare_edit'

type CompactToolTone = NonNullable<React.ComponentProps<typeof CompactToolRow>['tone']>

function readChangeDescriptor(result: unknown): Nullable<WorkspaceFileChangeDescriptor> {
  const resultRecord =
    result && isObject(result) ? (result as Record<string, unknown>) : null
  const source =
    resultRecord && !Object.is(resultRecord.change, undefined)
      ? resultRecord.change
      : result

  if (!isPresent(source) || !isObject(source)) return null

  const sourceRecord = source as Record<string, unknown>
  const changeId = sourceRecord.changeId
  const path = sourceRecord.path
  const created = sourceRecord.created

  if (!isString(changeId) || !isString(path) || !isBoolean(created)) return null

  const added = sourceRecord.added
  const removed = sourceRecord.removed

  return {
    changeId,
    path,
    created,
    added: isNumber(added) ? added : 0,
    removed: isNumber(removed) ? removed : 0,
  }
}

// 工作区内核工具结果会暴露事务标识、变更文件和补丁列表，
// 不再使用旧的变更标识、路径、创建标记描述符。这里把事务标识当作变更标识，
// 并从变更文件或补丁里选一个代表路径。
function readKernelTransactionDescriptor(result: unknown): Nullable<WorkspaceFileChangeDescriptor> {
  if (!result || !isObject(result)) return null

  const resultRecord = result as Record<string, unknown>
  // 单文件 ws_edit 返回 transactionId；多文件返回 transactionIds（复数），此时取第一个作代表。
  const transactionIds = resultRecord.transactionIds
  const transactionId = isString(resultRecord.transactionId)
    ? resultRecord.transactionId
    : isArray(transactionIds)
      ? transactionIds.find((entry): entry is string => isString(entry) && !entry.trim().isBlank)
      : undefined
  if (!isString(transactionId) || transactionId.trim().isBlank) return null

  const changedFiles = resultRecord.changedFiles
  let firstFromChanged: string | undefined
  if (isArray(changedFiles)) {
    firstFromChanged = changedFiles.find((entry): entry is string => isString(entry))
  }
  const patches = resultRecord.patches
  let firstPatch: Record<string, unknown> | undefined
  if (isArray(patches)) {
    firstPatch = patches.find(
      (entry): entry is Record<string, unknown> => !!entry && isObject(entry)
    )
  }
  const firstFromPatches = optionalWhenLazy(firstPatch && isString(firstPatch.path), () =>
    firstPatch!.path as string
  )

  const path: string | undefined = firstFromChanged ?? firstFromPatches
  if (!path) return null

  const newRevisions = resultRecord.newRevisions
  const isDeleted =
    newRevisions &&
    isObject(newRevisions) &&
    (newRevisions as Record<string, unknown>)[path] === 'deleted'

  const oldRevisions = resultRecord.oldRevisions
  const hadNoOldRevision =
    oldRevisions &&
    isObject(oldRevisions) &&
    !isPresent((oldRevisions as Record<string, unknown>)[path])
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
  const messageRecord = isObject(error) ? (error as Record<string, unknown>) : null
  return (
    (isString(error) && !error.trim().isBlank ? error : null) ??
    readStringPreserveOuterWhitespace(messageRecord, 'message') ??
    fallback
  )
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
  if (!isArray(result?.patches)) return []

  return result.patches.flatMap((patch) => {
    if (!patch || !isObject(patch)) return []
    const path = (patch as Record<string, unknown>).path
    return isNonBlankString(path) ? [path] : []
  })
}

function collectAdvisoryPaths(result: Nullable<Record<string, unknown>>): string[] {
  if (!isArray(result?.advisories)) return []

  return result.advisories.flatMap((advisory) => {
    if (!advisory || !isObject(advisory)) return []
    return collectStringArray((advisory as Record<string, unknown>).paths)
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
  return readFirstString(result?.transactionId, args?.transactionId)
}

function isWorkspaceApplyPreflight(result: Nullable<Record<string, unknown>>): boolean {
  return (
    isTrue(result?.blocked) ||
    (isString(result?.status) &&
      (result?.status === 'needs_model_review' || result?.status === 'needs_model_confirmation'))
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
  if (block.error) return zh ? '应用失败' : 'Failed'
  if (block.isRunning) return zh ? '正在应用' : 'Applying'
  if (isWorkspaceApplyRejected(result)) return zh ? '已拒绝' : 'Rejected'
  if (isWorkspaceApplyPreflight(result)) return zh ? '待确认' : 'Pending confirmation'
  switch (result?.status) {
    case 'needs_model_review': {
      return zh ? '待模型审核' : 'Needs review'
    }
    case 'validation_failed': {
      return zh ? '校验失败' : 'Validation failed'
    }
    case 'validated': {
      return zh ? '已校验' : 'Validated'
    }
  }
  if (isFalse(result?.changed)) return zh ? '无变化' : 'No changes'
  return zh ? '已写入' : 'Applied'
}

function getWorkspaceApplyTone(
  block: ToolCallBlock,
  result: Nullable<Record<string, unknown>>
): CompactToolTone {
  if (block.error) return 'error'
  switch (result?.status) {
    case 'validation_failed': {
      return 'error'
    }
    case 'needs_model_review': {
      return 'neutral'
    }
  }
  if (isWorkspaceApplyRejected(result) || isFalse(result?.changed)) return 'neutral'
  if (block.isRunning || isWorkspaceApplyPreflight(result)) return 'running'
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
  if (paths.isEmpty) return { label: fallback, title: fallback }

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
            // 每个编辑族工具用各自语义图标：ws_edit=铅笔 / apply=保存 / rollback=回退 / batch=堆叠。
            toolLeadingPhosphorIconForTool(block.toolName, 12)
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
    const capabilities = useChatToolRenderCapabilities()
    const {
      locale,
      t,
      messageLatest: globalMessageLatest,
      tLatest,
    } = useStableGlobalMessageTranslate()
    const change =
      readChangeDescriptor(block.result) ?? readKernelTransactionDescriptor(block.result)
    const inlinePreview = useMemo(() => buildInlineWriteFileChangePreview(block), [block])
    const path =
      change?.path ??
      inlinePreview?.path ??
      readStringPreserveOuterWhitespace(asRecord(block.result), 'path') ??
      readStringPreserveOuterWhitespace(asRecord(block.args), 'path') ??
      t('chat.fileChangeUnknownFile')
    const [preview, setPreview] = useState<Nullable<SystemFileChangePreviewResult>>(null)
    const [isLoadingPreview, setIsLoadingPreview] = useState(false)
    const [expandedKeys, setExpandedKeys] = useState<ReadonlySet<string>>(() => new Set())
    const [isTogglingChange, setIsTogglingChange] = useState(false)
    const effectivePreview = preview ?? inlinePreview
    const entryKey = change?.changeId ?? inlinePreview?.changeId ?? path
    const diffSummary = useMemo(
      () => (effectivePreview ? buildFileDiffSummary(effectivePreview.beforeContent, effectivePreview.afterContent) : null),
      [effectivePreview]
    )
    const canToggleChange = !!change?.changeId && !isFalse(effectivePreview?.revertAvailable)
    const entry: FileChangeSummaryListEntry = {
      key: entryKey,
      path,
      added: diffSummary?.added ?? 0,
      removed: diffSummary?.removed ?? 0,
      diffSummaries: diffSummary ? [diffSummary] : [],
      changeIds: canToggleChange ? [change.changeId] : [],
      disabled: !diffSummary,
      rolledBack: !!effectivePreview?.rolledBack,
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
      const getFileChangePreview = capabilities.getFileChangePreview

      if (!sessionId || !change?.changeId || !getFileChangePreview) {
        setPreview(null)
        setIsLoadingPreview(false)
        return
      }

      setIsLoadingPreview(true)

      try {
        setPreview(
          Result.unwrap(await getFileChangePreview(sessionId, change.changeId, change.path))
        )
      } catch (error) {
        log.debug('加载文件变更预览失败，隐藏该预览', {
          sessionId,
          changeId: change.changeId,
          path: change.path,
          error: String(error),
        })
        setPreview(null)
      } finally {
        setIsLoadingPreview(false)
      }
    }, [capabilities.getFileChangePreview, change?.changeId, sessionId])

    useEffect(() => {
      setExpandedKeys(new Set())
      void loadPreview()
    }, [loadPreview])

    async function handleOpenEntry(entryToOpen: FileChangeSummaryListEntry): Promise<void> {
      const openWorkspacePath = capabilities.openWorkspacePath

      if (!sessionId || !openWorkspacePath) return

      try {
        Result.unwrap(await openWorkspacePath(sessionId, entryToOpen.path))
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
      const restoreFileChange = capabilities.restoreFileChange
      const rollbackFileChange = capabilities.rollbackFileChange

      if (
        !sessionId ||
        !entryToToggle.changeIds ||
        entryToToggle.changeIds.isEmpty ||
        isTogglingChange ||
        !restoreFileChange ||
        !rollbackFileChange
      ) return

      setIsTogglingChange(true)

      try {
        const changeId = entryToToggle.changeIds[0]
        if (entryToToggle.rolledBack) {
          Result.unwrap(await restoreFileChange(sessionId, changeId))
        } else {
          Result.unwrap(await rollbackFileChange(sessionId, changeId))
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

    if (block.error) return (
        <CompactToolRow
          tone="error"
          icon={<NotePencilIcon size={12} />}
          label={getToolDisplayName(block.toolName, locale)}
          detail={detail}
          detailTitle={detail}
          count={getToolStatusLabel(block, locale)}
        />
      )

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
  // 所有写盘的文件编辑工具（ws_edit / ws_commit_edit / ws_apply_edit / rollback / batch）都渲染成
  // 紧凑的「工具调用」行：工具名 + 变更文件 + 状态。不再逐工具单独渲染差异卡——每条改动的 +/-
  // 差异统一由消息末尾那张汇总卡展示（见 MessageFileChangeSummary），避免中途一堆 +0-0 小卡。
  return <WorkspaceApplyEditRow {...props} />
})

FileChangeToolRender.displayName = 'FileChangeToolRender'

const WorkspaceEditToolRender = memo((props: FileChangeToolRenderProps): React.ReactElement => {
  if (props.block.toolName === WORKSPACE_PREPARE_EDIT_TOOL_NAME) return <WorkspacePrepareEditRender {...props} />

  return <WorkspaceApplyEditRow {...props} />
})

WorkspaceEditToolRender.displayName = 'WorkspaceEditToolRender'

export { FileChangeToolRender, WorkspaceEditToolRender }
