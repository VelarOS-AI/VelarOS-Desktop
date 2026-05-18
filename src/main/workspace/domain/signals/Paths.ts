import {
  WorkspaceInternalEntryNameSet,
  shouldSkipWorkspaceToolDirectory,
} from '@shared/constants/workspaceVisibility'

/**
 * Normalise a workspace-relative path for agent signal bookkeeping (posix slashes, safe segments).
 * Returns null when empty or path-traversal unsafe.
 */
export function normalizeWorkspaceRelativePath(raw: string): Nullable<string> {
  const rel = raw.replace(/\\/g, '/').replace(/^\/+/, '').trim()
  if (!rel || rel.includes('..')) {
    return null
  }
  return rel
}

/** Coarse ignore rules before touches hit the agent hint pipeline. */
export function shouldIgnoreRelativeWorkspacePath(rel: string): boolean {
  const norm = rel.replace(/\\/g, '/')
  const segments = norm.split('/').filter(Boolean)
  return segments.some(
    (segment, index) =>
      shouldSkipWorkspaceToolDirectory(segment) ||
      (index === segments.length - 1 && WorkspaceInternalEntryNameSet.has(segment)),
  )
}
