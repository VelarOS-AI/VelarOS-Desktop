import type {
  BrowserNavigationHistoryEntry,
  BrowserScreenshotArtifact,
  BrowserSiteContext,
} from '@velaros-ai/capabilities/browser/contracts'

import type { BrowserPageStageController } from '../useBrowserPageStage'

export interface UseChatBrowserWorkspaceSurfaceOptions {
  browserContext: Nullable<BrowserSiteContext>
  enterBrowserSite: (url: string) => Promise<void>
  leaveBrowserSite: () => Promise<void>
  persistedBrowserNavigationHistory: BrowserNavigationHistoryEntry[]
  persistedBrowserNavigationHistoryIndex: number
  persistedBrowserSiteUrls: string[]
  sessionId: string
  onScreenshotCaptured?: (
    sessionId: string,
    screenshot: BrowserScreenshotArtifact
  ) => boolean | Promise<boolean>
}

/**
 * 浏览器资源模块的地址、页面和导航端口；工作台布局不归模块持有。
 */
export interface ChatBrowserWorkspaceSurfaceModel {
  browserContext: Nullable<BrowserSiteContext>
  browserSiteUrls: string[]
  openBrowserHome: () => Promise<void>
  openBrowserLink: (url: string) => void
  selectBrowserSite: (url: string) => void
  stage: BrowserPageStageController
  webviewPartition: string
}
