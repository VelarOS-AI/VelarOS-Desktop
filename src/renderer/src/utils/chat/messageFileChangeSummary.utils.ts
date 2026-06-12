import { asRecord } from '@utils'

import type { ChatMessage, SystemFileChangePreviewResult, ToolCallBlock } from '@velaros/core/types'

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

function readFileChangeDescriptors(block: ToolCallBlock): MessageFileChangeDescriptor[] {
  const result = asRecord(block.result)
  if (!result) return []

  const descriptors: MessageFileChangeDescriptor[] = []

  // 工作区内核应用编辑会返回事务标识、变更文件和新修订。
  // 准备编辑也带事务标识和变更文件，但只是暂存，没有真正写盘，界面不应展示。
  // 用新修订（仅应用后才有）来区分两者。
  if (
    isString(result.transactionId) &&
    isArray(result.changedFiles) &&
    isPresent(asRecord(result.newRevisions))
  ) {
    result.changedFiles.forEach((path) => {
      if (isString(path)) {
        descriptors.push({
          changeId: result.transactionId as string,
          path,
          created: false,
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
  previews: SystemFileChangePreviewResult[]
): MessageFileChangeSummaryModel {
  const entriesByPath = new Map<string, MessageFileChangeSummaryEntry>()
  const changeIds: string[] = []

  previews.forEach((preview) => {
    const diffSummary = buildFileDiffSummary(preview.beforeContent, preview.afterContent)

    if (diffSummary.added === 0 && diffSummary.removed === 0) return

    const canToggleChange = !isFalse(preview.revertAvailable)
    if (canToggleChange) {
      changeIds.push(preview.changeId)
    }

    const entryKey = `${preview.rootPath ?? ''}\0${preview.path}`
    const existing =
      entriesByPath.get(entryKey) ??
      ({
        key: entryKey,
        rootPath: toNullable(preview.rootPath),
        path: preview.path,
        changeIds: [],
        previews: [],
        diffSummaries: [],
        added: 0,
        removed: 0,
        created: false,
        rolledBack: true,
      } satisfies MessageFileChangeSummaryEntry)

    if (canToggleChange) {
      existing.changeIds.push(preview.changeId)
    }
    existing.previews.push(preview)
    existing.diffSummaries.push(diffSummary)
    existing.rootPath = toNullable(existing.rootPath ?? preview.rootPath)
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
