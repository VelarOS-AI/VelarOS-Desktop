import {
  asRecord,
  readBoolean,
  readFirstString,
  readRecordsArray,
  readString,
} from '@utils'

import type { ChatMessage, ToolCallBlock } from '@velaros/core/types'

import { isFileChangeToolName } from '@shared/constants/toolRendering'

function addPath(target: string[], value: unknown): void {
  const path = readFirstString(value)
  if (!path) return

  target.push(path)
}

function addFirstPathFromRecord(
  target: string[],
  record: LooseOptional<Record<string, unknown>>
): void {
  addPath(target, readFirstString(record?.toPath, record?.path, record?.fromPath, record?.targetPath))
}

function collectPatchPaths(target: string[], patch: Nullable<string>): void {
  if (!patch) return

  patch.split(/\r?\n/).forEach((line) => {
    const match = line.match(/^\*\*\* (?:Add|Update|Delete) File: (.+)$/u)
    const moveMatch = line.match(/^\*\*\* Move to: (.+)$/u)
    addPath(target, match?.[1] ?? moveMatch?.[1])
  })
}

function collectOperationPaths(target: string[], args: LooseOptional<Record<string, unknown>>): void {
  readRecordsArray(args, 'operations').forEach((entry) => {
    const operation = asRecord(entry.operation) ?? entry
    addFirstPathFromRecord(target, operation)
  })
}

function collectArgumentPaths(block: ToolCallBlock): string[] {
  const paths: string[] = []
  const args = asRecord(block.args)

  addFirstPathFromRecord(paths, args)
  collectPatchPaths(paths, readString(args, 'patch'))
  collectOperationPaths(paths, args)

  readRecordsArray(args, 'edits').forEach((edit) => {
    addFirstPathFromRecord(paths, edit)
  })

  return paths
}

function collectChangedFilePaths(target: string[], result: LooseOptional<Record<string, unknown>>): void {
  const changedFiles = result?.changedFiles
  if (!Array.isArray(changedFiles)) return

  changedFiles.forEach((entry) => {
    if (typeof entry === 'string') {
      addPath(target, entry)
      return
    }

    addFirstPathFromRecord(target, asRecord(entry))
  })
}

function collectResultPaths(block: ToolCallBlock): string[] {
  const paths: string[] = []
  const result = asRecord(block.result)
  if (!result) return paths

  collectChangedFilePaths(paths, result)

  readRecordsArray(result, 'fileChanges').forEach((change) => {
    addFirstPathFromRecord(paths, change)
  })
  readRecordsArray(result, 'files').forEach((file) => {
    addFirstPathFromRecord(paths, file)
  })

  addFirstPathFromRecord(paths, asRecord(result.change))
  addFirstPathFromRecord(paths, result)

  return paths
}

function hasSkippedWriteResult(block: ToolCallBlock): boolean {
  const args = asRecord(block.args)
  const result = asRecord(block.result)

  return (
    readBoolean(args, 'dryRun') === true ||
    readBoolean(result, 'dryRun') === true ||
    readBoolean(result, 'changed') === false
  )
}

function pickActivePathForToolBlock(block: ToolCallBlock): Nullable<string> {
  if (block.error || !isFileChangeToolName(block.toolName) || hasSkippedWriteResult(block)) return null

  const resultPaths = block.result ? collectResultPaths(block) : []
  const paths = resultPaths.length > 0 ? resultPaths : collectArgumentPaths(block)

  return paths[0] ?? null
}

export function resolveChatWorkspaceStageActivePath(
  messages: readonly ChatMessage[]
): Nullable<string> {
  for (let messageIndex = messages.length - 1; messageIndex >= 0; messageIndex -= 1) {
    const message = messages[messageIndex]
    if (!message) continue

    for (let blockIndex = message.blocks.length - 1; blockIndex >= 0; blockIndex -= 1) {
      const block = message.blocks[blockIndex]
      if (block?.type !== 'tool-call') continue

      const path = pickActivePathForToolBlock(block)
      if (path) return path
    }
  }

  return null
}
