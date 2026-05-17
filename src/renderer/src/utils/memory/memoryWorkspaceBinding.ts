import type { MemoryRecord } from '@shared/types'

export function readMemoryMetaString(value: unknown): Nullable<string> {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null
}

function readNestedWorkspaceRoot(metadata: MemoryRecord['metadata']): Nullable<string> {
  const promotion = metadata.memoryPromotion
  if (!promotion || typeof promotion !== 'object' || Array.isArray(promotion)) {
    return null
  }

  return readMemoryMetaString((promotion as Record<string, unknown>).workspaceRoot)
}

/** Resolved workspace / repo directory stored on metadata or promotions. */
export function getMemoryWorkspaceRoot(memory: MemoryRecord): Nullable<string> {
  return (
    readMemoryMetaString(memory.metadata.workspaceRoot) ??
    readMemoryMetaString(memory.metadata.projectRoot) ??
    readNestedWorkspaceRoot(memory.metadata)
  )
}

export function getMemoryTaskOrBranchKey(memory: MemoryRecord): Nullable<string> {
  return (
    readMemoryMetaString(memory.metadata.taskKey) ??
    readMemoryMetaString(memory.metadata.issueKey) ??
    readMemoryMetaString(memory.metadata.branch)
  )
}

export function shortWorkspaceFolderLabel(scope: string): string {
  const normalized = scope.replace(/[\\/]+$/, '')
  const parts = normalized.split(/[\\/]/).filter((value) => !!value)
  return parts.at(-1) ?? normalized
}

export function normalizeWorkspaceRootPath(root: LooseOptional<string>): string {
  return (root ?? '').trim().replace(/[\\/]+$/, '')
}
