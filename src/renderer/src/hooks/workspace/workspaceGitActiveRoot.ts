import type { SystemOverview } from '@velaros/core/types'
import { isProjectWorkspaceRootSource } from '@velaros/core/constants/workspaceSpaces'

export function getActiveProjectWorkspaceRootPath(overview: SystemOverview): Nullable<string> {
  const activeRoot =
    overview.workspaceRoots.find((root) => root.path === overview.activeWorkspaceRoot) || null

  return activeRoot && isProjectWorkspaceRootSource(activeRoot.source) && activeRoot.exists
    ? activeRoot.path
    : null
}
