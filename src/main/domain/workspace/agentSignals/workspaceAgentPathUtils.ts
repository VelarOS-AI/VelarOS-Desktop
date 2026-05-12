/**
 * Normalise a workspace-relative path for agent signal bookkeeping (posix slashes, safe segments).
 * Returns null when empty or path-traversal unsafe.
 */
export function normalizeWorkspaceRelativePath(raw: string): string | null {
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
    (s) => s === '.git' || s === 'node_modules' || s === '.velaros-chat-payloads.json',
  )
}
