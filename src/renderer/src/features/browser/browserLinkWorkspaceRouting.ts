import type { ChatSession } from '@/hooks/chat/runtime/models/chatTypes'
import {
  areBrowserPageUrlsEquivalent,
  normalizeBrowserDisplayUrl,
} from '@/utils/workspace/browserAddress.utils'

type BrowserLinkWorkspaceAction =
  | { kind: 'ignore' }
  | { kind: 'navigate-current'; url: string }
  | { kind: 'open-browser'; url: string }

export function resolveBrowserLinkWorkspaceAction({
  currentView,
  currentUrl,
  targetUrl,
}: {
  currentView: ChatSession['resourceView']
  currentUrl?: LooseOptional<string>
  targetUrl?: LooseOptional<string>
}): BrowserLinkWorkspaceAction {
  const normalizedTargetUrl = normalizeBrowserDisplayUrl(targetUrl)
  if (!normalizedTargetUrl) return { kind: 'ignore' }

  if (currentView !== 'browser') return { kind: 'open-browser', url: normalizedTargetUrl }

  return areBrowserPageUrlsEquivalent(currentUrl, normalizedTargetUrl)
    ? { kind: 'ignore' }
    : { kind: 'navigate-current', url: normalizedTargetUrl }
}

/** 浏览器视图已有页面且没有对话内容时，首屏优先完整展示网页。 */
export function shouldOpenBrowserSideChatInitially({
  browserSiteUrl,
  isLanding,
}: {
  browserSiteUrl?: LooseOptional<string>
  isLanding: boolean
}): boolean {
  return !normalizeBrowserDisplayUrl(browserSiteUrl) || !isLanding
}
