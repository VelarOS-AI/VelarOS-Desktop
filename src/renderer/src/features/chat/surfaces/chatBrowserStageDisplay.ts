/**
 * Pure mapping from browser stage + workspace context to the address bar props consumed by `BrowserWorkspaceStage`.
 */

import type { BrowserSiteContext } from '@shared/types'
import type { BrowserPageStageController } from '@hooks/chat/browser/useBrowserPageStage'

export function chatBrowserStageDisplayUrls(
  stage: BrowserPageStageController,
  browserContext: BrowserSiteContext | null
): { currentUrl: string | null; currentUrlLabel: string } {
  return {
    currentUrl: stage.addressUrl ?? browserContext?.url ?? null,
    currentUrlLabel: stage.addressLabel,
  }
}
