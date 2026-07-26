import { asRecord, readBoolean, readFirstString, readNumber, readRecordsArray, readString } from '@utils'
import { isArray, isFalse, isTrue } from '@velaros-ai/core'
import type { ToolCallBlock } from '@velaros-ai/core/types'

import { isFileChangeToolName } from '@shared/constants/toolRendering'
import type { ChatMessage } from '@hooks/chat'

/** 会话改动清单条目（原 workbench 内嵌内核投影,随内嵌 workbench 摘除收编到 chat 层）。 */
export interface ChatWorkspaceStageSessionChangeEntry {
  key: string
  source: 'edit-log' | 'tool-result'
  toolCallId: string
  toolName: string
  path: string
  changeId: string
  added: number
  removed: number
  created: boolean
}

function buildEntryKey(changeId: string, path: string): string {
  return `${changeId}\0${path}`
}

function pushEntry(
  target: ChatWorkspaceStageSessionChangeEntry[],
  seenKeys: Set<string>,
  entry: Omit<ChatWorkspaceStageSessionChangeEntry, 'key'>
): void {
  const key = buildEntryKey(entry.changeId, entry.path)
  if (seenKeys.has(key)) return

  seenKeys.add(key)
  target.push({ ...entry, key })
}

function isSkippedWriteResult(block: ToolCallBlock): boolean {
  const args = asRecord(block.args)
  const result = asRecord(block.result)

  return (
    isTrue(args?.dryRun) ||
    isTrue(result?.dryRun) ||
    isFalse(result?.changed)
  )
}

function readCreatedFromRevisionMaps(
  path: string,
  result: LooseOptional<Record<string, unknown>>
): boolean {
  const newRevisions = asRecord(result?.newRevisions)
  if (newRevisions?.[path] === 'deleted') return false

  const oldRevisions = asRecord(result?.oldRevisions)
  return !!oldRevisions && !Object.hasOwn(oldRevisions, path)
}

function readChangeRecordEntry(
  block: ToolCallBlock,
  record: LooseOptional<Record<string, unknown>>
): Nullable<Omit<ChatWorkspaceStageSessionChangeEntry, 'key'>> {
  const source = asRecord(record?.change) ?? record
  const path = readString(source, 'path')
  if (!path) return null

  return {
    source: 'tool-result',
    toolCallId: block.toolCallId,
    toolName: block.toolName,
    path,
    changeId: readFirstString(source?.changeId, asRecord(block.result)?.transactionId) ?? block.toolCallId,
    added: readNumber(source, 'added') ?? 0,
    removed: readNumber(source, 'removed') ?? 0,
    created: !!readBoolean(source, 'created'),
  }
}

function collectEditLogEntries(block: ToolCallBlock): Array<Omit<ChatWorkspaceStageSessionChangeEntry, 'key'>> {
  if (block.toolName !== 'get_session_edit_log') return []

  const result = asRecord(block.result)
  const entries = readRecordsArray(result, 'entries')
  const output: Array<Omit<ChatWorkspaceStageSessionChangeEntry, 'key'>> = []

  for (let index = entries.length - 1; index >= 0; index -= 1) {
    const entry = entries[index]
    const path = readString(entry, 'path')
    if (!path) continue

    output.push({
      source: 'edit-log',
      toolCallId: block.toolCallId,
      toolName: readString(entry, 'tool') ?? 'workspace-edit',
      path,
      changeId: readString(entry, 'changeId') ?? `${block.toolCallId}:${path}`,
      added: readNumber(entry, 'added') ?? 0,
      removed: readNumber(entry, 'removed') ?? 0,
      created: !!readBoolean(entry, 'created'),
    })
  }

  return output
}

function collectKernelTransactionEntries(
  block: ToolCallBlock,
  result: Record<string, unknown>
): Array<Omit<ChatWorkspaceStageSessionChangeEntry, 'key'>> {
  const changedFiles = result.changedFiles
  if (!isArray(changedFiles)) return []

  const changeId = readString(result, 'transactionId') ?? block.toolCallId
  const output: Array<Omit<ChatWorkspaceStageSessionChangeEntry, 'key'>> = []

  for (let index = changedFiles.length - 1; index >= 0; index -= 1) {
    const entry = changedFiles[index]
    const path = readFirstString(entry, asRecord(entry)?.path)
    if (!path) continue

    output.push({
      source: 'tool-result',
      toolCallId: block.toolCallId,
      toolName: block.toolName,
      path,
      changeId,
      added: 0,
      removed: 0,
      created: readCreatedFromRevisionMaps(path, result),
    })
  }

  return output
}

function collectFileChangeEntries(block: ToolCallBlock): Array<Omit<ChatWorkspaceStageSessionChangeEntry, 'key'>> {
  if (block.error || !isFileChangeToolName(block.toolName) || isSkippedWriteResult(block)) return []

  const result = asRecord(block.result)
  if (!result) return []

  const entries: Array<Omit<ChatWorkspaceStageSessionChangeEntry, 'key'>> = [
    ...collectKernelTransactionEntries(block, result),
  ]

  const fileChanges = readRecordsArray(result, 'fileChanges')
  for (let index = fileChanges.length - 1; index >= 0; index -= 1) {
    const entry = readChangeRecordEntry(block, fileChanges[index])
    if (entry) entries.push(entry)
  }

  const files = readRecordsArray(result, 'files')
  for (let index = files.length - 1; index >= 0; index -= 1) {
    const entry = readChangeRecordEntry(block, files[index])
    if (entry) entries.push(entry)
  }

  const primary = readChangeRecordEntry(block, result)
  if (primary) entries.push(primary)

  return entries
}

function collectBlockEntries(block: ToolCallBlock): Array<Omit<ChatWorkspaceStageSessionChangeEntry, 'key'>> {
  return [...collectEditLogEntries(block), ...collectFileChangeEntries(block)]
}

export function resolveChatWorkspaceStageSessionChanges(
  messages: readonly ChatMessage[]
): ChatWorkspaceStageSessionChangeEntry[] {
  const entries: ChatWorkspaceStageSessionChangeEntry[] = []
  const seenKeys = new Set<string>()

  for (let messageIndex = messages.length - 1; messageIndex >= 0; messageIndex -= 1) {
    const message = messages[messageIndex]
    if (!message) continue

    for (let blockIndex = message.blocks.length - 1; blockIndex >= 0; blockIndex -= 1) {
      const block = message.blocks[blockIndex]
      if (block?.type !== 'tool-call') continue

      collectBlockEntries(block).forEach((entry) => {
        pushEntry(entries, seenKeys, entry)
      })
    }
  }

  return entries
}
