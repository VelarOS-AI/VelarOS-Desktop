import type { ProjectRootEntry } from '@velaros/ipc'

import type { BrowserSiteContext } from '@velaros-ai/capabilities/browser/contracts'
import { currentPlatform as platformCompatibility } from '@velaros-ai/velaros/core/platform'

import { formatBrowserAddressLabel } from '@/utils/workspace/browserAddress.utils'

export interface WorkspaceSessionMenuState {
  activeRootEntry: Nullable<ProjectRootEntry>
  activeBrowserSiteContext: Nullable<BrowserSiteContext>
  isBrowserStartPageActive?: boolean
  isSystemWorkspaceActive: boolean
  browserSiteUrls: string[]
  isMutating: boolean
  projectRoots: ProjectRootEntry[]
}

export function getWorkspaceLabel(path: string): string {
  return platformCompatibility.getPathTextBaseName(path) || path
}

export function getBrowserWorkspaceLabel(url: string): string {
  return formatBrowserAddressLabel(url, url)
}

export function sortProjectRoots(roots: ProjectRootEntry[]): ProjectRootEntry[] {
  return [...roots].sort((left, right) => {
    if (left.active !== right.active) return left.active ? -1 : 1

    return left.path.localeCompare(right.path)
  })
}
