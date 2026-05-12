import type { AppLocale, ToolCallBlock } from '@shared/types'
import { isCommandToolName, isFileChangeToolName } from '@shared/constants/toolRendering'
import type { MessageKey } from '@/i18n'
import { interpolate, readMessage } from '@/i18n/core/i18n.shared'

const DirectFileReadToolNames = new Set(['read_file', 'git_diff'])
const MultiFileReadToolNames = new Set(['read_files'])
const SearchToolNames = new Set([
  'find_files',
  'velaros_workspace_list_files',
  'velaros_workspace_search',
  'find_symbols',
  'find_references',
  'find_importers',
  'global_search',
  'search_in_files',
])

// move_file results carry fromPath/toPath but not changedFiles[]; handle separately.
// delete_file is removed (kernel handles it via velaros_workspace_apply_edit).
const FileMoveLegacyToolNames = new Set(['move_file'])

const UserInputToolNames = new Set(['ask_user'])
const UserConfirmationToolNames = new Set(['request_confirmation'])

interface ToolActivityCounts {
  editedFiles: Set<string>
  exploredFiles: Set<string>
  searchCount: number
  commandCount: number
  userInputCount: number
  userConfirmationCount: number
  planUpdateCount: number
  genericCount: number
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

function readBoolean(record: Record<string, unknown> | null, key: string): boolean | null {
  return record && typeof record[key] === 'boolean' ? (record[key] as boolean) : null
}

function readStringArray(record: Record<string, unknown> | null, key: string): string[] {
  if (!record || !Array.isArray(record[key])) {
    return []
  }

  return (record[key] as unknown[])
    .filter((value): value is string => typeof value === 'string')
    .map((value) => value.trim())
    .filter((value) => !value.isBlank)
}

function addPath(target: Set<string>, path: string | null | undefined): void {
  if (!path || path.trim().isBlank) {
    return
  }

  target.add(path.trim())
}

function addPaths(target: Set<string>, paths: string[]): void {
  paths.forEach((path) => addPath(target, path))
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

function collectPathsFromResultFiles(block: ToolCallBlock, target: Set<string>): void {
  const result = asRecord(block.result)
  const files = readRecordsArray(result, 'files')

  files.forEach((file) => {
    addPath(target, readString(file, 'toPath') ?? readString(file, 'path'))
  })
}

function collectPatchPaths(patch: string | null, target: Set<string>): void {
  if (!patch) {
    return
  }

  patch.split(/\r?\n/).forEach((line) => {
    const match = line.match(/^\*\*\* (?:Add|Update|Delete) File: (.+)$/)
    const moveMatch = line.match(/^\*\*\* Move to: (.+)$/)
    addPath(target, match?.[1] ?? moveMatch?.[1])
  })
}

function collectEditPaths(block: ToolCallBlock, target: Set<string>): boolean {
  if (block.error || !isFileChangeToolName(block.toolName)) {
    return false
  }

  const args = asRecord(block.args)
  const result = asRecord(block.result)
  const isDryRun = readBoolean(args, 'dryRun') === true || readBoolean(result, 'dryRun') === true
  const changed = readBoolean(result, 'changed')

  if (isDryRun || changed === false) {
    return false
  }

  const sizeBefore = target.size

  // @velaros/workspace kernel: applyEdit / rollback returns { changedFiles, newRevisions };
  // prepareEdit 也带 changedFiles 但仅 staged，未真正写盘，不计入「已编辑」统计。
  if (Array.isArray(result?.changedFiles) && asRecord(result?.newRevisions) !== null) {
    ;(result.changedFiles as unknown[]).forEach((item) => {
      addPath(target, typeof item === 'string' ? item : readString(asRecord(item), 'path'))
    })
    if (target.size > sizeBefore) {
      return true
    }
  }

  // 优先读规范字段 fileChanges
  if (Array.isArray(result?.fileChanges)) {
    ;(result.fileChanges as unknown[]).forEach((item) => {
      const rec = asRecord(item)
      addPath(target, readString(rec, 'path'))
    })
    if (target.size > sizeBefore) {
      return true
    }
  }

  // 兼容旧格式
  const change = asRecord(result?.change)
  collectPathsFromResultFiles(block, target)
  addPath(target, readString(change, 'path'))
  addPath(target, readString(result, 'toPath') ?? readString(result, 'path'))
  addPath(target, readString(args, 'toPath') ?? readString(args, 'path'))
  collectPatchPaths(readString(args, 'patch'), target)

  readRecordsArray(args, 'edits').forEach((edit) => {
    addPath(target, readString(edit, 'path'))
  })

  return target.size > sizeBefore
}

function collectExploredPaths(block: ToolCallBlock, target: Set<string>): void {
  const args = asRecord(block.args)
  const result = asRecord(block.result)

  if (block.toolName === 'velaros_workspace_read') {
    const batch = readRecordsArray(result, 'files')
    if (batch.length) {
      batch.forEach((file) => {
        const snap = asRecord(file.snapshot)
        addPath(target, readString(snap, 'path'))
      })
      return
    }
    addPath(target, readString(asRecord(result?.snapshot), 'path') ?? readString(args, 'path'))
    return
  }

  if (DirectFileReadToolNames.has(block.toolName)) {
    addPath(target, readString(result, 'path') ?? readString(args, 'path'))
    return
  }

  if (!MultiFileReadToolNames.has(block.toolName)) {
    return
  }

  const resultFiles = readRecordsArray(result, 'files')
  if (resultFiles.length) {
    resultFiles.forEach((file) => addPath(target, readString(file, 'path')))
    return
  }

  addPaths(target, readStringArray(args, 'paths'))
}

function getCommandCount(block: ToolCallBlock): number {
  if (isCommandToolName(block.toolName)) {
    return 1
  }

  if (block.toolName !== 'run_verification_plan') {
    return 0
  }

  const steps = readRecordsArray(asRecord(block.result), 'steps')
  const stepCommandCount = steps.filter((step) => !!readString(step, 'command')).length
  return stepCommandCount || 1
}

function translate(
  locale: AppLocale,
  key: MessageKey,
  params?: Record<string, string | number>
): string {
  return interpolate(readMessage(locale, key), params)
}

function countKey(count: number, singularKey: MessageKey, pluralKey: MessageKey): MessageKey {
  return count === 1 ? singularKey : pluralKey
}

function buildActivityParts(counts: ToolActivityCounts, locale: AppLocale): string[] {
  const parts: string[] = []

  if (counts.editedFiles.size) {
    parts.push(
      translate(
        locale,
        countKey(
          counts.editedFiles.size,
          'toolSummary.activityEditedFilesOne',
          'toolSummary.activityEditedFilesMany'
        ),
        { count: counts.editedFiles.size }
      )
    )
  }

  if (counts.exploredFiles.size) {
    parts.push(
      translate(
        locale,
        countKey(
          counts.exploredFiles.size,
          'toolSummary.activityExploredFilesOne',
          'toolSummary.activityExploredFilesMany'
        ),
        { count: counts.exploredFiles.size }
      )
    )
  }

  if (counts.searchCount) {
    parts.push(
      translate(
        locale,
        countKey(
          counts.searchCount,
          'toolSummary.activitySearchCountOne',
          'toolSummary.activitySearchCountMany'
        ),
        { count: counts.searchCount }
      )
    )
  }

  if (counts.commandCount) {
    parts.push(
      translate(
        locale,
        countKey(
          counts.commandCount,
          'toolSummary.activityCommandCountOne',
          'toolSummary.activityCommandCountMany'
        ),
        { count: counts.commandCount }
      )
    )
  }

  if (counts.userInputCount) {
    parts.push(
      translate(
        locale,
        countKey(
          counts.userInputCount,
          'toolSummary.activityAskedUserCountOne',
          'toolSummary.activityAskedUserCountMany'
        ),
        { count: counts.userInputCount }
      )
    )
  }

  if (counts.userConfirmationCount) {
    parts.push(
      translate(
        locale,
        countKey(
          counts.userConfirmationCount,
          'toolSummary.activityConfirmationCountOne',
          'toolSummary.activityConfirmationCountMany'
        ),
        { count: counts.userConfirmationCount }
      )
    )
  }

  if (counts.planUpdateCount) {
    parts.push(
      translate(
        locale,
        countKey(
          counts.planUpdateCount,
          'toolSummary.activityPlanUpdateCountOne',
          'toolSummary.activityPlanUpdateCountMany'
        ),
        { count: counts.planUpdateCount }
      )
    )
  }

  if (!parts.length && counts.genericCount) {
    parts.push(
      translate(
        locale,
        countKey(
          counts.genericCount,
          'toolSummary.activityUsedToolCountOne',
          'toolSummary.activityUsedToolCountMany'
        ),
        { count: counts.genericCount }
      )
    )
  }

  return parts
}

export function getToolActivityGroupSummary(blocks: ToolCallBlock[], locale: AppLocale): string {
  const counts: ToolActivityCounts = {
    editedFiles: new Set(),
    exploredFiles: new Set(),
    searchCount: 0,
    commandCount: 0,
    userInputCount: 0,
    userConfirmationCount: 0,
    planUpdateCount: 0,
    genericCount: 0,
  }

  blocks.forEach((block) => {
    if (block.toolName === 'update_plan') {
      counts.planUpdateCount += 1
      return
    }

    if (collectEditPaths(block, counts.editedFiles)) {
      return
    }

    // FileChangeTool 即使 dryRun / changed=false / 出错也不计入 genericCount
    if (isFileChangeToolName(block.toolName)) {
      return
    }

    if (!block.error && FileMoveLegacyToolNames.has(block.toolName)) {
      const args = asRecord(block.args)
      addPath(
        counts.editedFiles,
        readString(args, 'toPath') ?? readString(args, 'fromPath') ?? readString(args, 'path')
      )
      return
    }

    const commandCount = getCommandCount(block)
    if (commandCount > 0) {
      counts.commandCount += commandCount
      return
    }

    if (SearchToolNames.has(block.toolName)) {
      counts.searchCount += 1
      return
    }

    if (UserInputToolNames.has(block.toolName)) {
      counts.userInputCount += 1
      return
    }

    if (UserConfirmationToolNames.has(block.toolName)) {
      counts.userConfirmationCount += 1
      return
    }

    const exploredBefore = counts.exploredFiles.size
    collectExploredPaths(block, counts.exploredFiles)
    if (counts.exploredFiles.size > exploredBefore) {
      return
    }

    counts.genericCount += 1
  })

  return buildActivityParts(counts, locale).join(translate(locale, 'toolSummary.activitySeparator'))
}
