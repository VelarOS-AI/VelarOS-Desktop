import type { ChatMessage, SystemFileChangePreviewResult, ToolCallBlock } from '@shared/types'
import { buildFileDiffSummary, type FileDiffSummary } from '@utils/workspace/fileChangeDiff.utils'

export interface MessageFileChangeDescriptor {
  changeId: string
  path: string
  created: boolean
  toolCallId: string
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

function asRecord(value: unknown): Nullable<Record<string, unknown>> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

function readChangeDescriptor(
  value: unknown,
  toolCallId: string
): Nullable<MessageFileChangeDescriptor> {
  const record = asRecord(value)
  const source = asRecord(record?.change) ?? record
  const changeId = source?.changeId
  const path = source?.path
  const created = source?.created

  if (typeof changeId !== 'string' || typeof path !== 'string' || typeof created !== 'boolean') {
    return null
  }

  return {
    changeId,
    path,
    created,
    toolCallId,
  }
}

function readFileChangeDescriptors(block: ToolCallBlock): MessageFileChangeDescriptor[] {
  const result = asRecord(block.result)
  if (!result) {
    return []
  }

  const descriptors: MessageFileChangeDescriptor[] = []

  // @velaros/workspace kernel: applyEdit returns { transactionId, changedFiles, newRevisions }；
  // prepareEdit 也带 transactionId + changedFiles，但只是 staged，没有真正写盘，UI 不应展示。
  // 用 newRevisions（仅 apply 才有）来区分两者。
  if (
    typeof result.transactionId === 'string' &&
    Array.isArray(result.changedFiles) &&
    asRecord(result.newRevisions) != null
  ) {
    result.changedFiles.forEach((path) => {
      if (typeof path === 'string') {
        descriptors.push({
          changeId: result.transactionId as string,
          path,
          created: false,
          toolCallId: block.toolCallId,
        })
      }
    })
    if (descriptors.length > 0) {
      return descriptors
    }
  }

  // 优先读规范字段 fileChanges（后端所有写文件工具统一暴露）
  if (Array.isArray(result.fileChanges)) {
    result.fileChanges.forEach((item) => {
      const descriptor = readChangeDescriptor(item, block.toolCallId)
      if (descriptor) {
        descriptors.push(descriptor)
      }
    })
    if (descriptors.length > 0) {
      return descriptors
    }
  }

  // 兼容旧格式：顶层 change 或 files[].change
  const primaryDescriptor = readChangeDescriptor(result, block.toolCallId)
  if (primaryDescriptor) {
    descriptors.push(primaryDescriptor)
  }

  if (Array.isArray(result.files)) {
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
    if (block.type !== 'tool-call') {
      return
    }

    readFileChangeDescriptors(block).forEach((descriptor) => {
      // Use changeId + path as key so multiple files in the same workspace
      // kernel transaction (same transactionId) are all preserved.
      const key = `${descriptor.changeId}\0${descriptor.path}`
      if (!descriptors.has(key)) {
        descriptors.set(key, descriptor)
      }
    })
  })

  return [...descriptors.values()]
}

export function buildMessageFileChangeSummaryModel(
  previews: SystemFileChangePreviewResult[]
): MessageFileChangeSummaryModel {
  const entriesByPath = new Map<string, MessageFileChangeSummaryEntry>()
  const changeIds: string[] = []

  previews.forEach((preview) => {
    const diffSummary = buildFileDiffSummary(preview.beforeContent, preview.afterContent)

    if (diffSummary.added === 0 && diffSummary.removed === 0) {
      return
    }

    changeIds.push(preview.changeId)

    const entryKey = `${preview.rootPath ?? ''}\0${preview.path}`
    const existing =
      entriesByPath.get(entryKey) ??
      ({
        key: entryKey,
        rootPath: (isPresent(preview.rootPath) ? preview.rootPath : null),
        path: preview.path,
        changeIds: [],
        previews: [],
        diffSummaries: [],
        added: 0,
        removed: 0,
        created: false,
        rolledBack: true,
      } satisfies MessageFileChangeSummaryEntry)

    existing.changeIds.push(preview.changeId)
    existing.previews.push(preview)
    existing.diffSummaries.push(diffSummary)
    existing.rootPath = (<T,>(value: T) => (isPresent(value) ? value : null))(existing.rootPath ?? preview.rootPath)
    existing.added += diffSummary.added
    existing.removed += diffSummary.removed
    existing.created = existing.created || preview.created
    existing.rolledBack = existing.rolledBack && preview.rolledBack
    entriesByPath.set(entryKey, existing)
  })

  const entries = [...entriesByPath.values()]

  return {
    entries,
    changeIds,
    totalAdded: entries.reduce((total, entry) => total + entry.added, 0),
    totalRemoved: entries.reduce((total, entry) => total + entry.removed, 0),
  }
}
