import type { ChatMessage, ToolCallBlock } from '@shared/types'

export interface ChatActionItem {
  key: string
  kind: 'file'
  action:
    | 'created'
    | 'written'
    | 'modified'
    | 'deleted'
    | 'moved'
    | 'opened'
    | 'revealed'
    | 'log'
    | 'file'
  title: string
  detail?: string
  openPath?: string
}

const INLINE_FILE_CHANGE_TOOL_NAMES = new Set(['write_file', 'apply_patch', 'replace_in_file'])

function normalizePathCandidate(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null
  }

  const normalized = value.trim()
  return normalized.isBlank ? null : normalized
}

function getPathLabel(path: string): string {
  const normalized = path.replaceAll('\\', '/').replace(/\/+$/, '')
  const segments = normalized.split('/').filter(Boolean)
  return segments[segments.length - 1] || path
}

function buildPathDetail(path: string, title: string): string | undefined {
  const normalizedPath = path.replaceAll('\\', '/').replace(/\/+$/, '')
  const normalizedTitle = title.replaceAll('\\', '/').replace(/\/+$/, '')

  return normalizedPath === normalizedTitle ? undefined : path
}

function readObjectValue(record: Record<string, unknown>, key: string): unknown {
  return Object.prototype.hasOwnProperty.call(record, key) ? record[key] : undefined
}

function buildFileActionItem(
  key: string,
  action: ChatActionItem['action'],
  path: string,
  openPath?: string,
): ChatActionItem {
  const title = getPathLabel(path)

  return {
    key,
    kind: 'file',
    action,
    title,
    detail: buildPathDetail(path, title),
    openPath,
  }
}

function extractActionItemsFromTool(block: ToolCallBlock): ChatActionItem[] {
  if (INLINE_FILE_CHANGE_TOOL_NAMES.has(block.toolName)) {
    return []
  }

  if (!block.result || typeof block.result !== 'object' || Array.isArray(block.result)) {
    return []
  }

  const result = block.result as Record<string, unknown>

  switch (block.toolName) {
    case 'write_file': {
      const path = normalizePathCandidate(readObjectValue(result, 'path'))
      const created = readObjectValue(result, 'created') === true

      return path
        ? [buildFileActionItem(`write:${path}`, created ? 'created' : 'written', path, path)]
        : []
    }
    case 'replace_in_file': {
      const path = normalizePathCandidate(readObjectValue(result, 'path'))
      return path
        ? [buildFileActionItem(`replace:${path}`, 'modified', path, path)]
        : []
    }
    case 'apply_patch': {
      const path = normalizePathCandidate(readObjectValue(result, 'path'))
      return path
        ? [buildFileActionItem(`patch:${path}`, 'modified', path, path)]
        : []
    }
    case 'delete_file': {
      const path = normalizePathCandidate(readObjectValue(result, 'path'))
      return path
        ? [buildFileActionItem(`delete:${path}`, 'deleted', path)]
        : []
    }
    case 'move_file': {
      const toPath = normalizePathCandidate(readObjectValue(result, 'toPath'))
      return toPath
        ? [buildFileActionItem(`move:${toPath}`, 'moved', toPath, toPath)]
        : []
    }
    case 'open_path': {
      const path = normalizePathCandidate(readObjectValue(result, 'path'))
      return path
        ? [buildFileActionItem(`open:${path}`, 'opened', path, path)]
        : []
    }
    case 'reveal_path': {
      const path = normalizePathCandidate(readObjectValue(result, 'path'))
      return path
        ? [buildFileActionItem(`reveal:${path}`, 'revealed', path, path)]
        : []
    }
    case 'open_application': {
      const targetPath = normalizePathCandidate(readObjectValue(result, 'targetPath'))
      return targetPath
        ? [buildFileActionItem(`application:${targetPath}`, 'opened', targetPath, targetPath)]
        : []
    }
    case 'run_command':
    case 'run_system_command': {
      const backgroundProcess = readObjectValue(result, 'backgroundProcess')
      if (!backgroundProcess || typeof backgroundProcess !== 'object' || Array.isArray(backgroundProcess)) {
        return []
      }

      const logPath = normalizePathCandidate(readObjectValue(backgroundProcess as Record<string, unknown>, 'logPath'))
      return logPath
        ? [buildFileActionItem(`log:${logPath}`, 'log', logPath, logPath)]
        : []
    }
    default: {
      const genericPath = normalizePathCandidate(readObjectValue(result, 'path'))
      const created = readObjectValue(result, 'created')
      const opened = readObjectValue(result, 'opened')
      const deleted = readObjectValue(result, 'deleted')

      if (!genericPath || ![created, opened, deleted].some((value) => typeof value === 'boolean')) {
        return []
      }

      if (deleted === true) {
        return [buildFileActionItem(`generic-delete:${genericPath}`, 'deleted', genericPath)]
      }

      if (opened === true) {
        return [buildFileActionItem(`generic-open:${genericPath}`, 'opened', genericPath, genericPath)]
      }

      return [buildFileActionItem(`generic-file:${genericPath}`, 'file', genericPath, genericPath)]
    }
  }
}

export function extractChatActionItems(message: ChatMessage): ChatActionItem[] {
  const items = new Map<string, ChatActionItem>()

  for (const block of message.blocks) {
    if (block.type !== 'tool-call') {
      continue
    }

    for (const item of extractActionItemsFromTool(block)) {
      if (!items.has(item.key)) {
        items.set(item.key, item)
      }
    }
  }

  return [...items.values()]
}
