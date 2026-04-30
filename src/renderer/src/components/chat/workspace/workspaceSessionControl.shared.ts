import type { BrowserSiteContext, WorkspaceRootEntry } from '@shared/types'
import type { MessageKey } from '@/i18n'

export type WorkspaceSessionControlVariant = 'default' | 'plain'

export interface WorkspaceSessionControlProps {
  sessionId: string
  refreshKey?: number
  variant?: WorkspaceSessionControlVariant
  showAddButton?: boolean
  mode?: 'default' | 'add-only'
  readOnly?: boolean
}

export interface WorkspaceSessionFlyoutWorkspaceState {
  activeRootEntry: WorkspaceRootEntry | null
  activeRootLabel: string
  activeBrowserSiteContext: BrowserSiteContext | null
  browserSiteUrls: string[]
  error?: string | null
  isMutating: boolean
  workspaceRoots: WorkspaceRootEntry[]
}

export interface WorkspaceSessionFlyoutMenuState {
  open: boolean
  openMenu: () => void
  setOpen: (open: boolean) => void
}

export function getWorkspaceLabel(path: string): string {
  const normalized = path.replace(/\\/g, '/').replace(/\/+$/, '')
  const segments = normalized.split('/').filter(Boolean)
  return segments[segments.length - 1] || path
}

export function getWorkspaceRootDisplayName(root: WorkspaceRootEntry): string {
  return root.source === 'session' ? 'session' : getWorkspaceLabel(root.path)
}

export function getBrowserWorkspaceLabel(url: string): string {
  try {
    const parsedUrl = new URL(url)
    return parsedUrl.host || parsedUrl.origin
  } catch {
    return url
  }
}

export function getWorkspaceSourceLabel(
  root: WorkspaceRootEntry,
  t: (key: MessageKey) => string
): string {
  return root.source === 'session' ? t('workspace.sessionRoot') : t('workspace.projectRoot')
}

export function sortWorkspaceRoots(roots: WorkspaceRootEntry[]): WorkspaceRootEntry[] {
  return [...roots].sort((left, right) => {
    if (left.active !== right.active) {
      return left.active ? -1 : 1
    }

    return left.path.localeCompare(right.path)
  })
}
