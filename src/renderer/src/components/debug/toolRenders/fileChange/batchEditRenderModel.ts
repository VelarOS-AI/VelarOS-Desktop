import type { FileChangeSummaryListEntry } from '@components/chat/conversation/files/FileChangeSummaryList'
import type { SystemFileChangePreviewResult, ToolCallBlock } from '@shared/types'
import type { MessageKey } from '@/i18n'
import { buildFileDiffSummary, type FileDiffSummary } from '@utils/workspace/fileChangeDiff.utils'
import { platformCompatibility } from '@shared/utils/PlatformCompatibilityHelper'

export type Translate = (key: MessageKey, params?: Record<string, string | number>) => string

export interface BatchEditEntry {
  kind: string
  path: string
  startLine?: number
  endLine?: number
  replaceAll?: boolean
}

export interface BatchEditFileRow {
  path: string
  displayPath: string
  changeId: string | null
  edits: number
  replacements: number | null
  bytes: number | null
  changed: boolean | null
  entries: BatchEditEntry[]
}

export interface BatchEditModel {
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
    const replaceAll = readBoolean(edit, 'replaceAll')
    return {
      kind,
      path,
      ...(startLine !== null ? { startLine } : {}),
      ...(endLine !== null ? { endLine } : {}),
      ...(replaceAll !== null ? { replaceAll } : {}),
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

export function buildBatchEditModel(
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

export function buildSummaryParts(model: BatchEditModel, t: Translate): string[] {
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

export function getErrorMessage(error: unknown, fallback: string): string {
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

export function buildPreviewSummaryMap(
  previews: ReadonlyMap<string, SystemFileChangePreviewResult>
): Map<string, FileDiffSummary> {
  const summaries = new Map<string, FileDiffSummary>()

  previews.forEach((preview, changeId) => {
    summaries.set(changeId, buildFileDiffSummary(preview.beforeContent, preview.afterContent))
  })

  return summaries
}

export function buildPreviewChangeIdKey(files: readonly BatchEditFileRow[]): string {
  return files
    .map((file) => file.changeId)
    .filter((changeId): changeId is string => !!changeId)
    .join('\n')
}

export function buildFileChangeSummaryEntries(
  model: BatchEditModel,
  input: {
    diffSummaries: ReadonlyMap<string, FileDiffSummary>
    previews: ReadonlyMap<string, SystemFileChangePreviewResult>
    isLoadingPreviews: boolean
    togglingEntryKey: string | null
  }
): FileChangeSummaryListEntry[] {
  const { diffSummaries, previews, isLoadingPreviews, togglingEntryKey } = input
  return model.files.map((file) => {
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
  })
}
