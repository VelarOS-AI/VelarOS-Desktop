import type { ProjectRootEntry } from '@velaros/ipc'

import type { BrowserSiteContext } from '@velaros-ai/velaros/browser/contracts'
import { currentPlatform as platformCompatibility } from '@velaros-ai/velaros/core/platform'

import type { WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'
import { type MessageKey } from '@/i18n/messages/index'
import { formatBrowserAddressLabel } from '@/utils/workspace/browserAddress.utils'

export { normalizeBrowserWorkspaceUrls } from '@/utils/workspace/browserAddress.utils'

export type WorkspaceSessionControlVariant = 'default' | 'plain'

export interface WorkspaceSessionControlProps {
  sessionId: string
  space: WorkspaceSpaceKind
  refreshKey?: number
  variant?: WorkspaceSessionControlVariant
  showAddButton?: boolean
  mode?: 'default' | 'add-only'
  readOnly?: boolean
  browserStartPageActive?: boolean
  onCloseBrowserStartPage?: () => void
  onOpenBrowserStartPage?: () => void
}

export interface WorkspaceSessionFlyoutWorkspaceState {
  activeRootEntry: Nullable<ProjectRootEntry>
  activeRootLabel: string
  activeBrowserSiteContext: Nullable<BrowserSiteContext>
  isBrowserStartPageActive?: boolean
  isSystemWorkspaceActive: boolean
  browserSiteUrls: string[]
  error?: LooseOptional<string>
  isMutating: boolean
  projectRoots: ProjectRootEntry[]
}

export function getWorkspaceLabel(path: string): string {
  return platformCompatibility.getPathTextBaseName(path) || path
}

export function getWorkspaceRootDisplayName(root: ProjectRootEntry): string {
  return getWorkspaceLabel(root.path)
}

export function getBrowserWorkspaceLabel(url: string): string {
  return formatBrowserAddressLabel(url, url)
}

function normalizeWorkspaceSourceTagText(value: string): string {
  return value.trim().replace(/\s+/gu, ' ')
}

export function resolveWorkspaceSourceTagLabel(
  label: string,
  sourceLabel: string
): Nullable<string> {
  const normalizedSourceLabel = normalizeWorkspaceSourceTagText(sourceLabel)
  if (!normalizedSourceLabel) return null

  const normalizedLabel = normalizeWorkspaceSourceTagText(label)
  return normalizedLabel === normalizedSourceLabel ? null : sourceLabel
}

export function getWorkspaceSourceLabel(
  root: ProjectRootEntry,
  t: (key: MessageKey) => string
): string {
  return t('workspace.projectRoot')
}

export function sortProjectRoots(roots: ProjectRootEntry[]): ProjectRootEntry[] {
  return [...roots].sort((left, right) => {
    if (left.active !== right.active) return left.active ? -1 : 1

    return left.path.localeCompare(right.path)
  })
}
