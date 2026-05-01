import type { ChatMessage, ToolCallBlock } from '@shared/types'
import { isCommandToolName, isFileChangeToolName } from '@shared/constants/toolRendering'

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
  openPath?: string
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

function normalizeActionPathKey(item: ChatActionItem): string {
  return (item.openPath ?? item.detail ?? item.title)
    .trim()
    .replaceAll('\\', '/')
    .replace(/\/+$/u, '')
    .toLowerCase()
}

function shouldPreferIncomingActionItem(
  existing: ChatActionItem,
  incoming: ChatActionItem
): boolean {
  if (existing.action === 'file' && incoming.action === 'opened') {
    return false
  }

  if (existing.action === 'opened' && incoming.action === 'file') {
    return true
  }

  return false
}

function shouldMergeActionItemsForSamePath(
  existing: ChatActionItem,
  incoming: ChatActionItem
): boolean {
  return (
    (existing.action === 'file' && incoming.action === 'opened') ||
    (existing.action === 'opened' && incoming.action === 'file')
  )
}

function mergeActionItemsForSamePath(
  existing: ChatActionItem,
  incoming: ChatActionItem
): ChatActionItem {
  const preferred = shouldPreferIncomingActionItem(existing, incoming) ? incoming : existing
  const fallback = preferred === existing ? incoming : existing

  return {
    ...preferred,
    openPath: preferred.openPath ?? fallback.openPath,
  }
}

function extractActionItemsFromTool(block: ToolCallBlock): ChatActionItem[] {
  if (isFileChangeToolName(block.toolName)) {
    return []
  }

  if (!block.result || typeof block.result !== 'object' || Array.isArray(block.result)) {
    return []
  }

  const result = block.result as Record<string, unknown>

  if (isCommandToolName(block.toolName)) {
    return []
  }

  switch (block.toolName) {
    case 'delete_file': {
      const path = normalizePathCandidate(readObjectValue(result, 'path'))
      return path ? [buildFileActionItem(`delete:${path}`, 'deleted', path)] : []
    }
    case 'move_file': {
      const toPath = normalizePathCandidate(readObjectValue(result, 'toPath'))
      return toPath ? [buildFileActionItem(`move:${toPath}`, 'moved', toPath, toPath)] : []
    }
    case 'open_path': {
      const path = normalizePathCandidate(readObjectValue(result, 'path'))
      return path ? [buildFileActionItem(`open:${path}`, 'opened', path, path)] : []
    }
    case 'reveal_path': {
      const path = normalizePathCandidate(readObjectValue(result, 'path'))
      return path ? [buildFileActionItem(`reveal:${path}`, 'revealed', path, path)] : []
    }
    case 'open_application': {
      const targetPath = normalizePathCandidate(readObjectValue(result, 'targetPath'))
      return targetPath
        ? [buildFileActionItem(`application:${targetPath}`, 'opened', targetPath, targetPath)]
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
        return [
          buildFileActionItem(`generic-open:${genericPath}`, 'opened', genericPath, genericPath),
        ]
      }

      return [buildFileActionItem(`generic-file:${genericPath}`, 'file', genericPath, genericPath)]
    }
  }
}

export function extractChatActionItems(message: ChatMessage): ChatActionItem[] {
  const items = new Map<string, ChatActionItem>()
  const itemKeysByPath = new Map<string, string>()

  for (const block of message.blocks) {
    if (block.type !== 'tool-call') {
      continue
    }

    for (const item of extractActionItemsFromTool(block)) {
      const pathKey = normalizeActionPathKey(item)
      const existingItemKey = itemKeysByPath.get(pathKey)
      if (existingItemKey) {
        const existing = items.get(existingItemKey)
        if (existing && shouldMergeActionItemsForSamePath(existing, item)) {
          items.set(existingItemKey, mergeActionItemsForSamePath(existing, item))
          continue
        }
      }

      if (!items.has(item.key)) {
        items.set(item.key, item)
        if (item.action === 'file' || item.action === 'opened') {
          itemKeysByPath.set(pathKey, item.key)
        }
      }
    }
  }

  return [...items.values()]
}
