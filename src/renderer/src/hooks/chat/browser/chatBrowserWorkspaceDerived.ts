/**
 * Pure URL list normalization for browser workspace tabs (persisted URLs + active site).
 * Separated so stage IPC consumers stay obvious in `useChatBrowserWorkspaceSurface`.
 */

import type { BrowserSiteContext } from '@shared/types'
import { normalizeBrowserWorkspaceUrls } from '@components/business'

export function deriveChatBrowserSiteUrls(
  browserContext: Nullable<BrowserSiteContext>,
  persistedBrowserSiteUrls: string[]
): string[] {
  return normalizeBrowserWorkspaceUrls([browserContext?.url, ...persistedBrowserSiteUrls])
}
