import { WorkspaceSpaceKind } from '@velaros/core/constants/workspaceSpaces'

import {
  areBrowserPageUrlsEquivalent,
  normalizeBrowserDisplayUrl,
} from '@utils/browser/browserAddress.utils'

export type BrowserLinkWorkspaceAction =
  | { kind: 'ignore' }
  | { kind: 'navigate-current'; url: string }
  | { kind: 'create-workspace'; url: string }

export function resolveBrowserLinkWorkspaceAction({
  currentSpace,
  currentUrl,
  targetUrl,
}: {
  currentSpace: WorkspaceSpaceKind
  currentUrl?: LooseOptional<string>
  targetUrl?: LooseOptional<string>
}): BrowserLinkWorkspaceAction {
  const normalizedTargetUrl = normalizeBrowserDisplayUrl(targetUrl)
  if (!normalizedTargetUrl) return { kind: 'ignore' }

  if (currentSpace !== WorkspaceSpaceKind.Browser)
    return { kind: 'create-workspace', url: normalizedTargetUrl }

  return areBrowserPageUrlsEquivalent(currentUrl, normalizedTargetUrl)
    ? { kind: 'ignore' }
    : { kind: 'navigate-current', url: normalizedTargetUrl }
}

/** 带目标网页的新空成员来自链接跳转，首屏优先完整展示网页。 */
export function shouldOpenBrowserSideChatInitially({
  browserSiteUrl,
  isLanding,
}: {
  browserSiteUrl?: LooseOptional<string>
  isLanding: boolean
}): boolean {
  return !normalizeBrowserDisplayUrl(browserSiteUrl) || !isLanding
}
