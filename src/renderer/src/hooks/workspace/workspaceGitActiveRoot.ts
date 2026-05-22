import type { SystemOverview } from '@shared/types'

export function getActiveProjectWorkspaceRootPath(overview: SystemOverview): Nullable<string> {
  const activeRoot =
    overview.workspaceRoots.find((root) => root.path === overview.activeWorkspaceRoot) || null

  return activeRoot?.source === 'user' && activeRoot.exists ? activeRoot.path : null
}
