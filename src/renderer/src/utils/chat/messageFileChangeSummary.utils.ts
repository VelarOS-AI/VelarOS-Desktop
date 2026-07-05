import { asRecord } from '@utils'

import type {
  ChatMessage,
  SystemFileChangePreviewResult,
  ToolCallBlock,
  WorkspaceCheckpointFileDiff,
} from '@velaros/core/types'

import { buildFileDiffSummary, type FileDiffSummary } from '@utils/workspace/fileChangeDiff.utils'

export interface MessageFileChangeDescriptor {
  changeId: string
  path: string
  created: boolean
  toolCallId: string
  preview?: SystemFileChangePreviewResult
}

export interface MessageFileChangeSummaryEntry {
  key: string
  rootPath: Nullable<string>
  path: string
  changeIds: string[]
  previews: SystemFileChangePreviewResult[]
  diffSummaries: FileDiffSummary[]
  added: number
  removed: number
  created: boolean
  rolledBack: boolean
}

export interface MessageFileChangeSummaryModel {
  entries: MessageFileChangeSummaryEntry[]
  changeIds: string[]
  totalAdded: number
  totalRemoved: number
}

interface PreviewDiffAccumulator {
  entry: MessageFileChangeSummaryEntry
  beforeContent: string
  afterContent: string
}

function joinWorkspaceDiffPath(root: string, path: string): string {
  const normalizedPath = path.replace(/^\/+/u, '')
  if (!root) return normalizedPath
  return `${root.replace(/\/+$/u, '')}/${normalizedPath}`
}

function buildEntryKey(rootPath: Nullable<string>, path: string): string {
  return `${rootPath ?? ''}\0${path}`
}

function isEmptyFileDiffSummary(summary: FileDiffSummary): boolean {
  return summary.added === 0 && summary.removed === 0
}

function createMessageFileChangeSummaryEntry(
  key: string,
  rootPath: Nullable<string>,
  path: string,
  rolledBack: boolean
): MessageFileChangeSummaryEntry {
  return {
    key,
    rootPath,
    path,
    changeIds: [],
    previews: [],
    diffSummaries: [],
    added: 0,
    removed: 0,
    created: false,
    rolledBack,
  }
}

function applyDisplayDiffSummary(
  entry: MessageFileChangeSummaryEntry,
  summary: FileDiffSummary
): void {
  entry.diffSummaries = [summary]
  entry.added = summary.added
  entry.removed = summary.removed
}

export async function visitFileChangeIdsInToggleOrder(
  changeIds: readonly string[],
  restore: boolean,
  visit: (changeId: string) => Promise<void>
): Promise<void> {
  if (restore) {
    for (const changeId of changeIds) {
      await visit(changeId)
    }
    return
  }

  for (let index = changeIds.length - 1; index >= 0; index -= 1) {
    const changeId = changeIds[index]
    if (isUndefined(changeId)) continue
    await visit(changeId)
  }
}

function readChangeDescriptor(
  value: any,
  toolCallId: string
): Nullable<MessageFileChangeDescriptor> {
  const record = asRecord(value)
  const source = asRecord(record?.change) ?? record
  const changeId = source?.changeId
  const path = source?.path
  const created = source?.created

  if (!isString(changeId) || !isString(path) || !isBoolean(created)) return null

  return {
    changeId,
    path,
    created,
    toolCallId,
  }
}

function readFirstStringValue(...values: unknown[]): Nullable<string> {
  for (const value of values) {
    if (isString(value) && !value.trim().isBlank) return value
  }

  return null
}

export function buildInlineWriteFileChangePreview(
  block: ToolCallBlock
): Nullable<SystemFileChangePreviewResult> {
  if (block.toolName !== 'write') return null

  const result = asRecord(block.result)
  const args = asRecord(block.args)
  if (!result || !args || isFalse(result.changed)) return null

  const path = readFirstStringValue(result.path, args.path)
  const content = args.content
  if (!path || !isString(content)) return null

  const created = isTrue(result.created)
  const beforeContent = created
    ? ''
    : isString(result.beforeContent)
      ? result.beforeContent
      : null
  if (!isPresent(beforeContent)) return null

  return {
    changeId: `inline:${block.toolCallId}:${path}`,
    path,
    created,
    rolledBack: false,
    revertAvailable: false,
    beforeContent,
    afterContent: content,
  }
}

function readFileChangeDescriptors(block: ToolCallBlock): MessageFileChangeDescriptor[] {
  const result = asRecord(block.result)
  if (!result) return []

  const descriptors: MessageFileChangeDescriptor[] = []

  // 工作区内核应用编辑会返回事务标识、变更文件和新修订（仅应用后才有——据此和「预览事务」区分）。
  const newRevisions = asRecord(result.newRevisions)
  const oldRevisions = asRecord(result.oldRevisions)
  // 应用前没有旧修订、且不是被删除，即为新建文件——不能一律当作已存在文件。
  const isCreatedPath = (path: string): boolean =>
    newRevisions?.[path] !== 'deleted' && !!oldRevisions && !isPresent(oldRevisions[path])

  // 多文件 ws_edit 会**拆成多个并列事务**返回 transactions[]，每个事务对应自己的 changedFiles。
  // 必须按事务逐一映射 changeId——否则后面几个文件用第一个事务 id 去查预览会查不到，
  // 汇总卡就只显示第一个文件（这正是「只显示创建了 html」的根因）。
  if (isArray(result.transactions) && isPresent(newRevisions)) {
    result.transactions.forEach((entry) => {
      const txRecord = asRecord(entry)
      const txId = txRecord?.transactionId
      const txFiles = txRecord?.changedFiles
      if (!isString(txId) || !isArray(txFiles)) return
      txFiles.forEach((path) => {
        if (isString(path)) {
          descriptors.push({
            changeId: txId,
            path,
            created: isCreatedPath(path),
            toolCallId: block.toolCallId,
          })
        }
      })
    })
    if (!descriptors.isEmpty) return descriptors
  }

  // 单事务 / 回退：顶层 transactionId(单数) 或 transactionIds[0] + 顶层 changedFiles。
  const transactionId = isString(result.transactionId)
    ? result.transactionId
    : isArray(result.transactionIds)
      ? result.transactionIds.find(
          (entry): entry is string => isString(entry) && !entry.trim().isBlank
        )
      : undefined
  if (isString(transactionId) && isArray(result.changedFiles) && isPresent(newRevisions)) {
    result.changedFiles.forEach((path) => {
      if (isString(path)) {
        descriptors.push({
          changeId: transactionId,
          path,
          created: isCreatedPath(path),
          toolCallId: block.toolCallId,
        })
      }
    })
    if (!descriptors.isEmpty) return descriptors
  }

  // 优先读规范字段 fileChanges（后端所有写文件工具统一暴露）
  if (isArray(result.fileChanges)) {
    result.fileChanges.forEach((item) => {
      const descriptor = readChangeDescriptor(item, block.toolCallId)
      if (descriptor) {
        descriptors.push(descriptor)
      }
    })
    if (!descriptors.isEmpty) return descriptors
  }

  const inlineWritePreview = buildInlineWriteFileChangePreview(block)
  if (inlineWritePreview) {
    descriptors.push({
      changeId: inlineWritePreview.changeId,
      path: inlineWritePreview.path,
      created: inlineWritePreview.created,
      toolCallId: block.toolCallId,
      preview: inlineWritePreview,
    })
    return descriptors
  }

  // 兼容旧格式：顶层 change 或 files[].change
  const primaryDescriptor = readChangeDescriptor(result, block.toolCallId)
  if (primaryDescriptor) {
    descriptors.push(primaryDescriptor)
  }

  if (isArray(result.files)) {
    result.files.forEach((file) => {
      const descriptor = readChangeDescriptor(file, block.toolCallId)
      if (descriptor) {
        descriptors.push(descriptor)
      }
    })
  }

  return descriptors
}

export function extractMessageFileChangeDescriptors(
  message: Pick<ChatMessage, 'blocks'>
): MessageFileChangeDescriptor[] {
  const descriptors = new Map<string, MessageFileChangeDescriptor>()

  message.blocks.forEach((block) => {
    if (block.type !== 'tool-call') return

    readFileChangeDescriptors(block).forEach((descriptor) => {
      // 使用变更标识和路径作为键，确保同一个工作区内核事务里的多个文件都被保留。
      const key = `${descriptor.changeId}\0${descriptor.path}`
      if (!descriptors.has(key)) {
        descriptors.set(key, descriptor)
      }
    })
  })

  return [...descriptors.values()]
}

export function buildMessageFileChangeSummaryModel(
  previews: SystemFileChangePreviewResult[],
  workspaceDiffs: WorkspaceCheckpointFileDiff[] = []
): MessageFileChangeSummaryModel {
  const entriesByPath = new Map<string, MessageFileChangeSummaryEntry>()
  const previewAccumulators = new Map<string, PreviewDiffAccumulator>()
  const orderedPreviewChangeIds: string[] = []

  previews.forEach((preview) => {
    const diffSummary = buildFileDiffSummary(preview.beforeContent, preview.afterContent)

    if (isEmptyFileDiffSummary(diffSummary)) return

    const canToggleChange = !isFalse(preview.revertAvailable)
    if (canToggleChange) {
      orderedPreviewChangeIds.push(preview.changeId)
    }

    const entryKey = buildEntryKey(toNullable(preview.rootPath), preview.path)
    const accumulator =
      previewAccumulators.get(entryKey) ??
      ({
        entry: createMessageFileChangeSummaryEntry(
          entryKey,
          toNullable(preview.rootPath),
          preview.path,
          true
        ),
        beforeContent: preview.beforeContent,
        afterContent: preview.afterContent,
      } satisfies PreviewDiffAccumulator)

    if (canToggleChange) {
      accumulator.entry.changeIds.push(preview.changeId)
    }
    accumulator.entry.previews.push(preview)
    accumulator.entry.rootPath = toNullable(accumulator.entry.rootPath ?? preview.rootPath)
    accumulator.entry.created = accumulator.entry.created || preview.created
    accumulator.entry.rolledBack = accumulator.entry.rolledBack && preview.rolledBack
    accumulator.afterContent = preview.afterContent
    previewAccumulators.set(entryKey, accumulator)
  })

  previewAccumulators.forEach((accumulator, entryKey) => {
    const summary = buildFileDiffSummary(accumulator.beforeContent, accumulator.afterContent)
    if (isEmptyFileDiffSummary(summary)) return

    applyDisplayDiffSummary(accumulator.entry, summary)
    entriesByPath.set(entryKey, accumulator.entry)
  })

  workspaceDiffs.forEach((diff) => {
    const diffSummary = buildFileDiffSummaryFromUnifiedPatch(diff.patch, {
      additions: diff.additions,
      deletions: diff.deletions,
      binary: diff.binary,
    })

    if (diffSummary.added === 0 && diffSummary.removed === 0 && !diff.binary) return

    const absolutePath = joinWorkspaceDiffPath(diff.root, diff.path)
    const entryKey = buildEntryKey(diff.root, absolutePath)
    const fallbackEntryKey = buildEntryKey(null, absolutePath)
    const existingKey = entriesByPath.has(entryKey)
      ? entryKey
      : entriesByPath.has(fallbackEntryKey)
        ? fallbackEntryKey
        : entryKey
    const existing =
      entriesByPath.get(existingKey) ??
      createMessageFileChangeSummaryEntry(existingKey, diff.root, absolutePath, false)

    applyDisplayDiffSummary(existing, diffSummary)
    existing.rootPath = toNullable(existing.rootPath ?? diff.root)
    existing.created = existing.created || diff.status === 'added'
    existing.rolledBack = existing.changeIds.isEmpty ? false : existing.rolledBack
    entriesByPath.set(existingKey, existing)
  })

  const entries = [...entriesByPath.values()]
  const visibleChangeIds = new Set(entries.flatMap((entry) => entry.changeIds))
  const changeIds = orderedPreviewChangeIds.filter((changeId) => visibleChangeIds.has(changeId))

  return {
    entries,
    changeIds,
    totalAdded: entries.reduce((total, entry) => total + entry.added, 0),
    totalRemoved: entries.reduce((total, entry) => total + entry.removed, 0),
  }
}

function buildFileDiffSummaryFromUnifiedPatch(
  patch: string,
  options: {
    additions: number
    deletions: number
    binary: boolean
  }
): FileDiffSummary {
  if (options.binary) return {
      added: options.additions,
      removed: options.deletions,
      rows: [
        {
          kind: 'context',
          oldLineNumber: null,
          newLineNumber: null,
          text: 'Binary file changed',
        },
      ],
    }

  const rows: FileDiffSummary['rows'] = []
  let oldLineNumber = 0
  let newLineNumber = 0

  for (const rawLine of patch.split(/\r?\n/u)) {
    const hunkMatch = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/u.exec(rawLine)
    if (hunkMatch) {
      oldLineNumber = +hunkMatch[1]
      newLineNumber = +hunkMatch[2]
      continue
    }

    if (oldLineNumber <= 0 && newLineNumber <= 0) continue
    if (rawLine.startsWith('+++') || rawLine.startsWith('---')) continue

    if (rawLine.startsWith('+')) {
      rows.push({
        kind: 'add',
        oldLineNumber: null,
        newLineNumber: newLineNumber++,
        text: rawLine.slice(1),
      })
      continue
    }

    if (rawLine.startsWith('-')) {
      rows.push({
        kind: 'remove',
        oldLineNumber: oldLineNumber++,
        newLineNumber: null,
        text: rawLine.slice(1),
      })
      continue
    }

    if (rawLine.startsWith('\\')) continue

    const contextText = rawLine.startsWith(' ') ? rawLine.slice(1) : rawLine
    rows.push({
      kind: 'context',
      oldLineNumber: oldLineNumber++,
      newLineNumber: newLineNumber++,
      text: contextText,
    })
  }

  return {
    added: rows.filter((row) => row.kind === 'add').length || options.additions,
    removed: rows.filter((row) => row.kind === 'remove').length || options.deletions,
    rows,
  }
}
