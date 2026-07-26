import type { SystemOverview } from '@velaros-ai/system-tools'
import { isProjectWorkspaceRootSource } from '@velaros-ai/workspace'

export function getActiveProjectWorkspaceRootPath(overview: SystemOverview): Nullable<string> {
  const activeRoot =
    overview.workspaceRoots.find((root) => root.path === overview.activeWorkspaceRoot) || null

  return activeRoot && isProjectWorkspaceRootSource(activeRoot.source) && activeRoot.exists
    ? activeRoot.path
    : null
}
