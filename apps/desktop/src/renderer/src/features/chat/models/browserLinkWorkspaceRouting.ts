import type { WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'
import { isSiteBoundSpace } from '@components/business/workspace/workspaceSpaceDescriptors'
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

  // 空间可组装（宪章 §2）：非站点绑定空间里点开链接 = 新建浏览器工作区（查 descriptor.binding）。
  if (!isSiteBoundSpace(currentSpace)) return { kind: 'create-workspace', url: normalizedTargetUrl }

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
