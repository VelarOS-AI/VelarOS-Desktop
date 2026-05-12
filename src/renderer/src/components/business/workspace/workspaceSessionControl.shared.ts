import type { BrowserSiteContext, WorkspaceRootEntry } from '@shared/types'
import { platformCompatibility } from '@shared/utils/PlatformCompatibilityHelper'
import type { MessageKey } from '@/i18n'
import {
  areBrowserSiteUrlsEquivalent,
  formatBrowserAddressLabel,
  getBrowserSiteKey,
  normalizeBrowserDisplayUrl,
} from '@/utils/browser/browserAddress.utils'

export type WorkspaceSessionControlVariant = 'default' | 'plain'

export interface WorkspaceSessionControlProps {
  sessionId: string
  refreshKey?: number
  variant?: WorkspaceSessionControlVariant
  showAddButton?: boolean
  mode?: 'default' | 'add-only'
  readOnly?: boolean
  /** When true, stretches to fill a wide parent (e.g. landing page card). */
  blockLayout?: boolean
}

export interface WorkspaceSessionFlyoutWorkspaceState {
  activeRootEntry: WorkspaceRootEntry | null
  activeRootLabel: string
  activeBrowserSiteContext: BrowserSiteContext | null
  browserSiteUrls: string[]
  error?: string | null
  isMutating: boolean
  workspaceRoots: WorkspaceRootEntry[]
  /** debug 模式下的会话标识；有浏览器上下文或项目工区时主文案仍显示工作区名，此项用于悬停提示 */
  debugLabel?: string
}

export function getWorkspaceLabel(path: string): string {
  return platformCompatibility.getPathTextBaseName(path) || path
}

export function getWorkspaceRootDisplayName(root: WorkspaceRootEntry): string {
  return root.source === 'session' ? 'session' : getWorkspaceLabel(root.path)
}

export function getBrowserWorkspaceLabel(url: string): string {
  return formatBrowserAddressLabel(url, url)
}

export function isBrowserWorkspaceUrlActive(
  activeUrl: string | null | undefined,
  candidateUrl: string | null | undefined
): boolean {
  return areBrowserSiteUrlsEquivalent(activeUrl, candidateUrl)
}

export function normalizeBrowserWorkspaceUrls(urls: Array<string | null | undefined>): string[] {
  const seenKeys = new Set<string>()
  const normalizedUrls: string[] = []

  for (const url of urls) {
    const normalizedUrl = normalizeBrowserDisplayUrl(url)
    const siteKey = getBrowserSiteKey(normalizedUrl)
    if (!normalizedUrl || !siteKey || seenKeys.has(siteKey)) {
      continue
    }

    seenKeys.add(siteKey)
    normalizedUrls.push(normalizedUrl)
  }

  return normalizedUrls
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
