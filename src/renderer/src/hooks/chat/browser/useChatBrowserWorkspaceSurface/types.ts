import type {
  BrowserNavigationHistoryEntry,
  BrowserSiteContext,
} from '@shared/types'
import type { BrowserPageStageController } from '@hooks/chat/browser/useBrowserPageStage'

export interface UseChatBrowserWorkspaceSurfaceOptions {
  browserContext: Nullable<BrowserSiteContext>
  enterBrowserSite: (url: string) => Promise<void>
  leaveBrowserSite: () => Promise<void>
  persistedBrowserNavigationHistory: BrowserNavigationHistoryEntry[]
  persistedBrowserNavigationHistoryIndex: number
  persistedBrowserSiteUrls: string[]
  sessionId: string
}

/**
 * Stable browser-workspace view model for Chat (URLs, layout flag, navigation stage).
 * Returned by `useChatBrowserWorkspaceSurface` for wiring into surfaces and chrome hooks.
 */
export interface ChatBrowserWorkspaceSurfaceModel {
  browserContext: Nullable<BrowserSiteContext>
  browserSiteUrls: string[]
  isBrowserLayoutActive: boolean
  openBrowserLink: (url: string) => void
  selectBrowserSite: (url: string) => void
  stage: BrowserPageStageController
  webviewPartition: string
}

export type UseChatBrowserWorkspaceSurfaceReturn = ChatBrowserWorkspaceSurfaceModel
