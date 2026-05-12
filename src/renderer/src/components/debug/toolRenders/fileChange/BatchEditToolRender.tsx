import React, { memo, useCallback, useEffect, useMemo, useState } from 'react'
import {
  CodeIcon,
  SpinnerGapIcon,
  WarningCircleIcon,
} from '@phosphor-icons/react'
import type { SystemFileChangePreviewResult, ToolCallBlock } from '@shared/types'
import { Result } from '@shared/result'
import { platformCompatibility } from '@shared/utils/PlatformCompatibilityHelper'
import { CompactToolRow, Stack, ToolDisclosureCard } from '@/components/ui'
import {
  FileChangeSummaryList,
  type FileChangeSummaryListEntry,
} from '@/components/chat/conversation/files/FileChangeSummaryList'
import { useGlobalMessage } from '@/contexts/GlobalMessageContext'
import { useI18n, type MessageKey } from '@/i18n'
import { buildFileDiffSummary, type FileDiffSummary } from '@/utils/workspace/fileChangeDiff.utils'
import { getToolDisplayName, getToolStatusLabel } from '@/utils/tool/toolCallSummary.utils'
import { ToolRenderRegistry } from '@/utils/tool/ToolRenderRegistry'
import styles from '@/styles/components/debug/toolRenders/fileChange/FileChangeToolRender.module.css'

type Translate = (key: MessageKey, params?: Record<string, string | number>) => string

interface BatchEditEntry {
  kind: string
  path: string
  startLine?: number
  endLine?: number
  replaceAll?: boolean
}

interface BatchEditFileRow {
  path: string
  displayPath: string
  changeId: string | null
  edits: number
  replacements: number | null
  bytes: number | null
  changed: boolean | null
  entries: BatchEditEntry[]
}

interface BatchEditModel {
  dryRun: boolean
  editCount: number
  changedFiles: number | null
  files: BatchEditFileRow[]
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

function readString(record: Record<string, unknown> | null, key: string): string | null {
  if (!record || typeof record[key] !== 'string') {
    return null
  }

  const value = String(record[key]).trim()
  return value.isBlank ? null : value
}

function readNumber(record: Record<string, unknown> | null, key: string): number | null {
  return record && typeof record[key] === 'number' && Number.isFinite(record[key])
    ? (record[key] as number)
    : null
}

function readBoolean(record: Record<string, unknown> | null, key: string): boolean | null {
  return record && typeof record[key] === 'boolean' ? (record[key] as boolean) : null
}

function readRecordsArray(
  record: Record<string, unknown> | null,
  key: string
): Record<string, unknown>[] {
  if (!record || !Array.isArray(record[key])) {
    return []
  }

  return (record[key] as unknown[]).flatMap((item) => {
    const itemRecord = asRecord(item)
    return itemRecord ? [itemRecord] : []
  })
}

function normalizePath(path: string): string {
  return platformCompatibility.normalizePathTextForComparison(path)
}

function pathsMatch(filePath: string, editPath: string): boolean {
  const normalizedFilePath = normalizePath(filePath)
  const normalizedEditPath = normalizePath(editPath)
  return (
    normalizedFilePath === normalizedEditPath ||
    normalizedFilePath.endsWith(`/${normalizedEditPath}`)
  )
}

function readBatchEditEntries(args: Record<string, unknown> | null): BatchEditEntry[] {
  return readRecordsArray(args, 'edits').flatMap((edit) => {
    const kind = readString(edit, 'kind')
    const path = readString(edit, 'path')
    if (!kind || !path) {
      return []
    }

    const startLine = readNumber(edit, 'startLine')
    const endLine = readNumber(edit, 'endLine')
    return {
      kind,
      path,
      startLine: startLine ?? undefined,
      endLine: endLine ?? undefined,
      replaceAll: readBoolean(edit, 'replaceAll') ?? undefined,
    }
  })
}

function groupEntriesByPath(entries: BatchEditEntry[]): Map<string, BatchEditEntry[]> {
  const grouped = new Map<string, BatchEditEntry[]>()
  entries.forEach((entry) => {
    const current = grouped.get(entry.path) ?? []
    current.push(entry)
    grouped.set(entry.path, current)
  })
  return grouped
}

function findEntriesForFile(filePath: string, entries: BatchEditEntry[]): BatchEditEntry[] {
  return entries.filter((entry) => pathsMatch(filePath, entry.path))
}

function buildBatchEditModel(
  block: ToolCallBlock,
  formatPathForDisplay?: (path: string) => string
): BatchEditModel {
  const args = asRecord(block.args)
  const result = asRecord(block.result)
  const entries = readBatchEditEntries(args)
  const resultFiles = readRecordsArray(result, 'files')
  const editCount = readNumber(result, 'editCount') ?? entries.length
  const dryRun = readBoolean(result, 'dryRun') ?? readBoolean(args, 'dryRun') === true
  const changedFiles = readNumber(result, 'changedFiles')

  if (resultFiles.length) {
    return {
      dryRun,
      editCount,
      changedFiles,
      files: resultFiles.flatMap((file) => {
        const path = readString(file, 'path')
        if (!path) {
          return []
        }

        const fileEntries = findEntriesForFile(path, entries)
        const change = asRecord(file.change)
        const edits = readNumber(file, 'edits') ?? fileEntries.length
        return {
          path,
          displayPath: formatPathForDisplay ? formatPathForDisplay(path) : path,
          changeId: readString(change, 'changeId'),
          edits,
          replacements: readNumber(file, 'replacements'),
          bytes: readNumber(file, 'bytes'),
          changed: readBoolean(file, 'changed'),
          entries: fileEntries,
        }
      }),
    }
  }

  const groupedEntries = groupEntriesByPath(entries)
  const files = [...groupedEntries.entries()].map(([path, fileEntries]) => ({
    path,
    displayPath: formatPathForDisplay ? formatPathForDisplay(path) : path,
    changeId: null,
    edits: fileEntries.length,
    replacements: null,
    bytes: null,
    changed: null,
    entries: fileEntries,
  }))

  return {
    dryRun,
    editCount,
    changedFiles,
    files,
  }
}

function countKey(count: number, singularKey: MessageKey, pluralKey: MessageKey): MessageKey {
  return count === 1 ? singularKey : pluralKey
}

function buildSummaryParts(model: BatchEditModel, t: Translate): string[] {
  const fileCount = model.files.length
  const parts = [
    t(
      countKey(
        model.editCount,
        'chat.fileChangeBatchEditCountOne',
        'chat.fileChangeBatchEditCountMany'
      ),
      { count: model.editCount }
    ),
    t(
      countKey(
        fileCount,
        'chat.fileChangeBatchFileCountOne',
        'chat.fileChangeBatchFileCountMany'
      ),
      { count: fileCount }
    ),
  ]

  if (model.dryRun) {
    parts.push(t('chat.fileChangeBatchDryRun'))
  } else if (model.changedFiles !== null) {
    parts.push(
      t(
        countKey(
          model.changedFiles,
          'chat.fileChangeBatchChangedFileCountOne',
          'chat.fileChangeBatchChangedFileCountMany'
        ),
        { count: model.changedFiles }
      )
    )
  }

  return parts
}

function getErrorMessage(error: unknown, fallback: string): string {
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

function buildPreviewSummaryMap(
  previews: ReadonlyMap<string, SystemFileChangePreviewResult>
): Map<string, FileDiffSummary> {
  const summaries = new Map<string, FileDiffSummary>()

  previews.forEach((preview, changeId) => {
    summaries.set(changeId, buildFileDiffSummary(preview.beforeContent, preview.afterContent))
  })

  return summaries
}

const BatchEditToolRender = memo(
  ({
    block,
    compact = false,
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
    const displayName = getToolDisplayName(block.toolName, locale)
    const model = useMemo(
      () => buildBatchEditModel(block, formatPathForDisplay),
      [block, formatPathForDisplay]
    )
    const summaryParts = buildSummaryParts(model, t)
    const summaryText = summaryParts.join(' · ')
    const errorMessage = block.error
      ? getErrorMessage(block.error, t('chat.fileChangeErrorFallback'))
      : null
    const previewChangeIdKey = useMemo(
      () =>
        model.files
          .map((file) => file.changeId)
          .filter((changeId): changeId is string => !!changeId)
          .join('\n'),
      [model]
    )
    const [previews, setPreviews] = useState<ReadonlyMap<string, SystemFileChangePreviewResult>>(
      () => new Map()
    )
    const [isLoadingPreviews, setIsLoadingPreviews] = useState(false)
    const [expandedChangeIds, setExpandedChangeIds] = useState<ReadonlySet<string>>(() => new Set())
    const [togglingEntryKey, setTogglingEntryKey] = useState<string | null>(null)
    const diffSummaries = useMemo(() => buildPreviewSummaryMap(previews), [previews])
    const fileChangeEntries = useMemo<FileChangeSummaryListEntry[]>(
      () =>
        model.files.map((file) => {
          const diffSummary = file.changeId ? diffSummaries.get(file.changeId) : null
          const isLoading = isLoadingPreviews && !!file.changeId && !diffSummary
          const preview = file.changeId ? previews.get(file.changeId) : null
          const key = file.changeId ?? file.path

          return {
            key,
            path: file.path,
            added: diffSummary?.added ?? 0,
            removed: diffSummary?.removed ?? 0,
            diffSummaries: diffSummary ? [diffSummary] : [],
            changeIds: file.changeId ? [file.changeId] : [],
            disabled: !diffSummary,
            rolledBack: preview?.rolledBack ?? false,
            isToggling: togglingEntryKey === key,
            addedLabel: isLoading ? '+…' : undefined,
            removedLabel: isLoading ? '-…' : undefined,
          }
        }),
      [diffSummaries, isLoadingPreviews, model.files, previews, togglingEntryKey]
    )
    const isUnchanged =
      !block.error &&
      !block.isRunning &&
      !model.dryRun &&
      model.changedFiles !== null &&
      model.changedFiles === 0
    const tone = block.isRunning
      ? 'running'
      : block.error
        ? 'error'
        : model.dryRun
          ? 'warning'
          : isUnchanged
            ? 'neutral'
            : 'success'

    const loadPreviews = useCallback(async (): Promise<void> => {
      const changeIds = previewChangeIdKey.split('\n').filter((changeId) => !changeId.isBlank)
      if (!sessionId || !changeIds.length) {
        setPreviews(new Map())
        setIsLoadingPreviews(false)
        return
      }

      setIsLoadingPreviews(true)

      const results = await Promise.all(
        changeIds.map(async (changeId) => {
          try {
            return Result.unwrap(await window.api.getFileChangePreview(sessionId, changeId))
          } catch {
            return null
          }
        })
      )

      const nextPreviews = new Map<string, SystemFileChangePreviewResult>()
      results.forEach((preview) => {
        if (preview) {
          nextPreviews.set(preview.changeId, preview)
        }
      })
      setPreviews(nextPreviews)
      setIsLoadingPreviews(false)
    }, [previewChangeIdKey, sessionId])

    useEffect(() => {
      let cancelled = false
      setExpandedChangeIds(new Set())

      void loadPreviews().catch(() => {
        if (!cancelled) {
          setIsLoadingPreviews(false)
        }
      })

      return () => {
        cancelled = true
      }
    }, [loadPreviews])

    function toggleDiff(key: string): void {
      setExpandedChangeIds((current) => {
        const next = new Set(current)
        if (next.has(key)) {
          next.delete(key)
        } else {
          next.add(key)
        }
        return next
      })
    }

    async function handleOpenEntry(entry: FileChangeSummaryListEntry): Promise<void> {
      if (!sessionId) {
        return
      }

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

    async function handleToggleEntryChanges(entry: FileChangeSummaryListEntry): Promise<void> {
      if (!sessionId || !entry.changeIds?.length || togglingEntryKey) {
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

    if (compact) {
      return (
        <CompactToolRow
          tone={tone}
          icon={block.isRunning ? <SpinnerGapIcon size={12} /> : <CodeIcon size={12} />}
          label={displayName}
          detail={errorMessage ?? summaryText}
          detailTitle={errorMessage ?? summaryText}
          count={getToolStatusLabel(block, locale)}
        />
      )
    }

    return (
      <ToolDisclosureCard
        className={styles.batchEditCard}
        statusTone={tone}
        statusIcon={
          block.isRunning ? (
            <SpinnerGapIcon size={13} className={styles.spinIcon} />
          ) : block.error || model.dryRun ? (
            <WarningCircleIcon size={13} weight="fill" />
          ) : undefined
        }
        leadingIcon={<CodeIcon size={12} className={styles.fileIcon} />}
        title={displayName}
        subtitle={
          errorMessage ? (
            <p className={styles.errorText} title={errorMessage}>
              {errorMessage}
            </p>
          ) : undefined
        }
        defaultOpen={false}
        lazyContent={false}
        contentMaxHeight="none"
      >
        <Stack className={styles.batchEditBody} gap="xs">
          {model.files.length ? (
            <FileChangeSummaryList
              entries={fileChangeEntries}
              expandedKeys={expandedChangeIds}
              formatPathForDisplay={formatPathForDisplay}
              onOpenEntry={(entry) => {
                void handleOpenEntry(entry)
              }}
              onToggleEntry={toggleDiff}
              onToggleEntryChanges={(entry) => {
                void handleToggleEntryChanges(entry)
              }}
            />
          ) : (
            <div className={styles.feedbackCard}>
              {block.isRunning
                ? t('chat.fileChangeBatchApplying')
                : t('chat.fileChangePreviewUnavailable')}
            </div>
          )}
        </Stack>
      </ToolDisclosureCard>
    )
  }
)

BatchEditToolRender.displayName = 'BatchEditToolRender'

ToolRenderRegistry.register('batch_edit', BatchEditToolRender)

// ---------------------------------------------------------------------------
// WorkspacePrepareEditRender — velaros_workspace_prepare_edit result display
// Shows the prepared transaction: file list, risk, changed lines, dry-run flag.
// ---------------------------------------------------------------------------

const WorkspacePrepareEditRender = memo(
  ({
    block,
    compact = false,
  }: {
    block: ToolCallBlock
    compact?: boolean
    formatPathForDisplay?: (path: string) => string
  }): React.ReactElement => {
    const { locale } = useI18n()
    const displayName = getToolDisplayName(block.toolName, locale)
    const result = block.result && typeof block.result === 'object' ? (block.result as Record<string, unknown>) : null
    const status = getToolStatusLabel(block, locale)

    const patches: Array<{ path?: string; changedLines?: number; risk?: string }> =
      Array.isArray(result?.patches)
        ? (result!.patches as Array<Record<string, unknown>>).map((p) => ({
            path: typeof p.path === 'string' ? p.path : undefined,
            changedLines: typeof p.changedLines === 'number' ? p.changedLines : undefined,
            risk: typeof p.risk === 'string' ? p.risk : undefined,
          }))
        : []

    const changedFiles: string[] = Array.isArray(result?.changedFiles)
      ? (result!.changedFiles as unknown[]).filter((f): f is string => typeof f === 'string')
      : patches.map((p) => p.path ?? '').filter(Boolean)

    const totalChangedLines =
      typeof result?.changedLines === 'number'
        ? result.changedLines
        : patches.reduce((sum, p) => sum + (p.changedLines ?? 0), 0)

    const risk = typeof result?.risk === 'string' ? result.risk : 'low'
    const isDryRun = result?.dryRun === true
    const transactionId = typeof result?.transactionId === 'string' ? result.transactionId : null
    const errorMessage = block.error ? String(block.error) : null

    const summaryText = errorMessage
      ? errorMessage
      : block.isRunning
        ? 'Preparing…'
        : changedFiles.length > 0
          ? `${changedFiles.length} file${changedFiles.length !== 1 ? 's' : ''} · ${totalChangedLines} line${totalChangedLines !== 1 ? 's' : ''} · ${risk} risk${isDryRun ? ' · dry run' : ''}`
          : status

    if (compact) {
      return <CompactToolRow icon={<CodeIcon />} label={displayName} detail={summaryText} tone={errorMessage ? 'error' : undefined} />
    }

    return (
      <ToolDisclosureCard
        leadingIcon={<CodeIcon />}
        title={displayName}
        meta={summaryText}
        statusTone={errorMessage ? 'error' : undefined}
        defaultOpen={!!errorMessage}
      >
        <Stack gap="xs">
          {transactionId && (
            <div className={styles.feedbackCard} style={{ fontSize: '0.75rem', opacity: 0.6 }}>
              tx: {transactionId}
            </div>
          )}
          {changedFiles.length > 0 && (
            <div className={styles.feedbackCard}>
              {changedFiles.map((path, i) => {
                const patch = patches.find((p) => p.path === path)
                return (
                  <div key={i} style={{ display: 'flex', justifyContent: 'space-between', padding: '2px 0' }}>
                    <span style={{ fontFamily: 'monospace', fontSize: '0.8rem' }}>{path}</span>
                    {patch?.changedLines !== undefined && (
                      <span style={{ opacity: 0.6, fontSize: '0.75rem' }}>
                        {patch.changedLines} lines · {patch.risk ?? 'low'}
                      </span>
                    )}
                  </div>
                )
              })}
            </div>
          )}
        </Stack>
      </ToolDisclosureCard>
    )
  }
)

WorkspacePrepareEditRender.displayName = 'WorkspacePrepareEditRender'

ToolRenderRegistry.register('velaros_workspace_prepare_edit', WorkspacePrepareEditRender)

export { BatchEditToolRender, WorkspacePrepareEditRender }
