import { isRecord } from '@utils'
import type { ToolCallBlock } from '@velaros-ai/agent/protocol'
import { isEmpty, isFalse, isPresent, isTrue, isUndefined, toNullable } from '@velaros-ai/core'
import { buildFileDiffSummary, type FileDiffSummary } from '@velaros-ai/ui/conversation'

import type { DesktopProjectFileChangePreviewResult } from '@velaros/ipc'
import type { ProjectCheckpointFileDiff } from '@velaros/ipc'

import type { ChatMessage } from '@hooks/chat'

export interface MessageFileChangeDescriptor {
  changeId: string
  path: string
  created: boolean
  toolCallId: string
  preview?: DesktopProjectFileChangePreviewResult
}

function readChangeDescriptor(
  value: unknown,
  toolCallId: string
): Nullable<MessageFileChangeDescriptor> {
  if (!isRecord(value)) return null
  const source = isRecord(value.change) ? value.change : value
  if (
    typeof source.changeId !== 'string' ||
    typeof source.path !== 'string' ||
    typeof source.created !== 'boolean'
  )
    return null

  return {
    changeId: source.changeId,
    path: source.path,
    created: source.created,
    toolCallId,
  }
}

function readFileChangeDescriptors(block: ToolCallBlock): MessageFileChangeDescriptor[] {
  if (!isRecord(block.result)) return []

  const result = block.result
  const descriptors: MessageFileChangeDescriptor[] = []
  const newRevisions = isRecord(result.newRevisions) ? result.newRevisions : null
  const oldRevisions = isRecord(result.oldRevisions) ? result.oldRevisions : null
  const isCreatedPath = (path: string): boolean =>
    newRevisions?.[path] !== 'deleted' && oldRevisions !== null && oldRevisions[path] == null

  if (Array.isArray(result.transactions) && newRevisions) {
    for (const entry of result.transactions) {
      if (!isRecord(entry) || typeof entry.transactionId !== 'string') continue
      if (!Array.isArray(entry.changedFiles)) continue
      for (const path of entry.changedFiles) {
        if (typeof path !== 'string') continue
        descriptors.push({
          changeId: entry.transactionId,
          path,
          created: isCreatedPath(path),
          toolCallId: block.toolCallId,
        })
      }
    }
    if (!isEmpty(descriptors)) return descriptors
  }

  const transactionId =
    typeof result.transactionId === 'string'
      ? result.transactionId
      : Array.isArray(result.transactionIds)
        ? result.transactionIds.find(
            (entry): entry is string => typeof entry === 'string' && !!entry.trim()
          )
        : undefined
  if (transactionId && Array.isArray(result.changedFiles) && newRevisions) {
    for (const path of result.changedFiles) {
      if (typeof path !== 'string') continue
      descriptors.push({
        changeId: transactionId,
        path,
        created: isCreatedPath(path),
        toolCallId: block.toolCallId,
      })
    }
    if (!isEmpty(descriptors)) return descriptors
  }

  if (Array.isArray(result.fileChanges)) {
    for (const item of result.fileChanges) {
      const descriptor = readChangeDescriptor(item, block.toolCallId)
      if (descriptor) descriptors.push(descriptor)
    }
    if (!isEmpty(descriptors)) return descriptors
  }

  const primaryDescriptor = readChangeDescriptor(result, block.toolCallId)
  if (primaryDescriptor) descriptors.push(primaryDescriptor)

  if (Array.isArray(result.files)) {
    for (const file of result.files) {
      const descriptor = readChangeDescriptor(file, block.toolCallId)
      if (descriptor) descriptors.push(descriptor)
    }
  }

  return descriptors
}

export function extractMessageFileChangeDescriptors(
  message: Pick<ChatMessage, 'blocks'>
): MessageFileChangeDescriptor[] {
  const descriptors = new Map<string, MessageFileChangeDescriptor>()
  for (const block of message.blocks) {
    if (block.type !== 'tool-call') continue
    for (const descriptor of readFileChangeDescriptors(block)) {
      const key = `${descriptor.changeId}\0${descriptor.path}`
      if (!descriptors.has(key)) descriptors.set(key, descriptor)
    }
  }
  return [...descriptors.values()]
}

/**
 * 一条消息里工具改动过的文件路径。
 *
 * 与 `extractMessageFileChangeDescriptors` 是两件事，别合并：那个要的是**可单独撤销的事务 id**
 * （逐文件回退按钮用），依赖 `newRevisions/oldRevisions` 这类富返回；这里只要**改过哪些路径**，
 * 只读当前 `project:*` 工具真实产出的 `changedFiles`。回溯预览与回溯说明用后者——它必须在
 * 富返回缺席时仍然可靠，否则弹窗会告诉用户「没有文件改动」而实际改了一堆。
 */
export function extractMessageChangedFilePaths(message: Pick<ChatMessage, 'blocks'>): string[] {
  const paths = new Set<string>()

  for (const block of message.blocks) {
    if (block.type !== 'tool-call' || !isRecord(block.result)) continue

    const changedFiles = block.result.changedFiles
    if (Array.isArray(changedFiles))
      for (const path of changedFiles) if (typeof path === 'string' && path.trim()) paths.add(path)

    const transactions = block.result.transactions
    if (Array.isArray(transactions))
      for (const entry of transactions) {
        if (!isRecord(entry) || !Array.isArray(entry.changedFiles)) continue
        for (const path of entry.changedFiles)
          if (typeof path === 'string' && path.trim()) paths.add(path)
      }
  }

  return [...paths]
}

/**
 * 一条消息里**已完成**的工具调用名（按出现序，不去重——回溯说明要报次数）。
 *
 * 只数已完成的：中止运行会留下 isRunning 且无结果的 block，把它算成「执行过」会让回溯说明
 * 向模型陈述一次根本没跑到底的调用。判据与 `serializeMessages` 的回放过滤保持同一条口径。
 */
export function extractMessageToolCallNames(message: Pick<ChatMessage, 'blocks'>): string[] {
  const names: string[] = []

  for (const block of message.blocks) {
    if (block.type !== 'tool-call' || isTrue(block.isRunning)) continue
    if (!isPresent(block.result) && !block.serializedResult && !block.error) continue
    const name = block.toolName?.trim()
    if (name) names.push(name)
  }

  return names
}

export interface MessageFileChangeSummaryEntry {
  key: string
  rootPath: Nullable<string>
  path: string
  changeIds: string[]
  previews: DesktopProjectFileChangePreviewResult[]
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

export function buildMessageFileChangeSummaryModel(
  previews: DesktopProjectFileChangePreviewResult[],
  workspaceDiffs: ProjectCheckpointFileDiff[] = []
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
    existing.rolledBack = isEmpty(existing.changeIds) ? false : existing.rolledBack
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
  if (options.binary)
    return {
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
