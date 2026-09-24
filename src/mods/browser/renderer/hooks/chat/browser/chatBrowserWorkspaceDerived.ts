/**
 * 汇总浏览器工作区标签地址，保持持久化地址与当前站点的去重规则一致。
 */

import type { BrowserSiteContext } from '@velaros-ai/velaros/browser/contracts'

import { normalizeBrowserWorkspaceUrls } from '../../../utils/browser/browserAddress.utils'

export function deriveChatBrowserSiteUrls(
  browserContext: Nullable<BrowserSiteContext>,
  persistedBrowserSiteUrls: string[]
): string[] {
  return normalizeBrowserWorkspaceUrls([browserContext?.url, ...persistedBrowserSiteUrls])
}
