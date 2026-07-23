import {
  asRecord,
  readBoolean,
  readNumber,
  readRecordsArray,
  readString,
  readStringPreserveOuterWhitespace,
} from '@utils'

import { isBlank, isObject, isPresent, isString, optionalWhenLazy,toOptional } from '@velaros/core'
import { type SystemFileChangePreviewResult, type ToolCallBlock } from '@velaros/core/types'
import { platformCompatibility } from '@velaros/core/utils/PlatformCompatibilityHelper'

import type { FileChangeSummaryListEntry } from '@components/chat/conversation/files/FileChangeSummaryList'
import { buildFileDiffSummary, type FileDiffSummary } from '@utils/workspace/fileChangeDiff.utils'
import type { MessageKey } from '@/i18n'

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
  changeId: Nullable<string>
  edits: number
  replacements: Nullable<number>
  bytes: Nullable<number>
  changed: Nullable<boolean>
  entries: BatchEditEntry[]
}

export interface BatchEditModel {
  dryRun: boolean
  editCount: number
  changedFiles: Nullable<number>
  files: BatchEditFileRow[]
}

const PreviewKeySeparator = '\u0000'

export interface FileChangePreviewRequestKey {
  key: string
  changeId: string
  path: string
}

export function buildFileChangePreviewKey(changeId: string, path: string): string {
  return `${changeId}${PreviewKeySeparator}${path}`
}

export function parseFileChangePreviewKey(key: string): Nullable<FileChangePreviewRequestKey> {
  const separatorIndex = key.indexOf(PreviewKeySeparator)
  if (separatorIndex < 0) return null

  const changeId = key.slice(0, separatorIndex)
  const path = key.slice(separatorIndex + PreviewKeySeparator.length)
  if (isBlank(changeId) || isBlank(path)) return null

  return { key, changeId, path }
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

function readBatchEditEntries(args: Nullable<Record<string, any>>): BatchEditEntry[] {
  return readRecordsArray(args, 'edits').flatMap((edit) => {
    const kind = readString(edit, 'kind')
    const path = readString(edit, 'path')
    if (!kind || !path) return []

    const startLine = readNumber(edit, 'startLine')
    const endLine = readNumber(edit, 'endLine')
    const replaceAll = readBoolean(edit, 'replaceAll')
    return {
      kind,
      path,
      startLine: toOptional(startLine),
      endLine: toOptional(endLine),
      replaceAll: toOptional(replaceAll),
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
  const dryRun = readBoolean(result, 'dryRun') ?? !!readBoolean(args, 'dryRun')
  const changedFiles = readNumber(result, 'changedFiles')

  if (resultFiles.length) return {
      dryRun,
      editCount,
      changedFiles,
      files: resultFiles.flatMap((file) => {
        const path = readString(file, 'path')
        if (!path) return []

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

export function buildSummaryParts(model: BatchEditModel, t: Translate): string[] {
  const fileCount = model.files.length
  const parts = [
    t(
      model.editCount === 1
        ? 'chat.fileChangeBatchEditCountOne'
        : 'chat.fileChangeBatchEditCountMany',
      { count: model.editCount }
    ),
    t(fileCount === 1 ? 'chat.fileChangeBatchFileCountOne' : 'chat.fileChangeBatchFileCountMany', {
      count: fileCount,
    }),
  ]

  if (model.dryRun) {
    parts.push(t('chat.fileChangeBatchDryRun'))
  } else if (isPresent(model.changedFiles)) {
    parts.push(
      t(
        model.changedFiles === 1
          ? 'chat.fileChangeBatchChangedFileCountOne'
          : 'chat.fileChangeBatchChangedFileCountMany',
        { count: model.changedFiles }
      )
    )
  }

  return parts
}

export function getErrorMessage(error: unknown, fallback: string): string {
  const messageRecord = isObject(error) ? (error as Record<string, unknown>) : null
  return (
    (isString(error) && !isBlank(error.trim()) ? error : null) ??
    readStringPreserveOuterWhitespace(messageRecord, 'message') ??
    fallback
  )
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
    .map((file) => file.changeId ? buildFileChangePreviewKey(file.changeId, file.path) : null)
    .filter((key): key is string => !!key)
    .join('\n')
}

export function buildFileChangeSummaryEntries(
  model: BatchEditModel,
  input: {
    diffSummaries: ReadonlyMap<string, FileDiffSummary>
    previews: ReadonlyMap<string, SystemFileChangePreviewResult>
    isLoadingPreviews: boolean
    togglingEntryKey: Nullable<string>
  }
): FileChangeSummaryListEntry[] {
  const { diffSummaries, previews, isLoadingPreviews, togglingEntryKey } = input
  return model.files.map((file) => {
    const previewKey = file.changeId ? buildFileChangePreviewKey(file.changeId, file.path) : null
    const diffSummary = previewKey ? diffSummaries.get(previewKey) : null
    const isLoading = isLoadingPreviews && !!file.changeId && !diffSummary
    const preview = previewKey ? previews.get(previewKey) : null
    const key = previewKey ?? file.path

    return {
      key,
      path: file.path,
      added: diffSummary?.added ?? 0,
      removed: diffSummary?.removed ?? 0,
      diffSummaries: diffSummary ? [diffSummary] : [],
      changeIds: file.changeId ? [file.changeId] : [],
      disabled: !diffSummary,
      rolledBack:!!preview?.rolledBack,
      isToggling: togglingEntryKey === key,
      addedLabel: optionalWhenLazy(isLoading, () => '+…'),
      removedLabel: optionalWhenLazy(isLoading, () => '-…'),
    }
  })
}
