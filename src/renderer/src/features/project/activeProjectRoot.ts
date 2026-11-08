import type { DesktopSpaceOverview } from '@velaros/ipc'

/** 概览里的活动项目根；未登记或已不存在时为 null。 */
export function getActiveProjectWorkspaceRootPath(
  overview: DesktopSpaceOverview
): Nullable<string> {
  const activeRoot =
    overview.projectRoots.find((root) => root.path === overview.activeProjectRoot) || null

  return activeRoot?.exists ? activeRoot.path : null
}
