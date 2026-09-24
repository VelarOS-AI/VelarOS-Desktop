import { isProjectRootSource } from '@velaros/ipc'

import type { DesktopSpaceOverview } from '@velaros/ipc'

export function getActiveProjectWorkspaceRootPath(
  overview: DesktopSpaceOverview
): Nullable<string> {
  const activeRoot =
    overview.projectRoots.find((root) => root.path === overview.activeProjectRoot) || null

  return activeRoot && isProjectRootSource(activeRoot.source) && activeRoot.exists
    ? activeRoot.path
    : null
}
