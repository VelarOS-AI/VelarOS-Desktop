/**
 * Pure mapping from browser stage + workspace context to the address bar props consumed by `BrowserWorkspaceStage`.
 */

import type { BrowserSiteContext } from '@shared/types'
import type { BrowserPageStageController } from '@hooks/chat/browser/useBrowserPageStage'

export function chatBrowserStageDisplayUrls(
  stage: BrowserPageStageController,
  browserContext: Nullable<BrowserSiteContext>
): { currentUrl: Nullable<string>; currentUrlLabel: string } {
  return {
    currentUrl: (<T,>(value: T) => (isPresent(value) ? value : null))(stage.addressUrl ?? browserContext?.url),
    currentUrlLabel: stage.addressLabel,
  }
}
