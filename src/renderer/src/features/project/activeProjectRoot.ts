import { isProjectRootSource } from '@velaros/ipc'

import type { DesktopSpaceOverview } from '@velaros/ipc'

/** 概览里的活动项目根；它不是用户项目根或已不存在时为 null。 */
export function getActiveProjectWorkspaceRootPath(
  overview: DesktopSpaceOverview
): Nullable<string> {
  const activeRoot =
    overview.projectRoots.find((root) => root.path === overview.activeProjectRoot) || null

  return activeRoot && isProjectRootSource(activeRoot.source) && activeRoot.exists
    ? activeRoot.path
    : null
}
