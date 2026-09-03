import type {
  BrowserAutomationMode,
  BrowserNavigationHistoryEntry,
  BrowserScreenshotArtifact,
  BrowserSiteContext,
} from '@velaros-ai/browser/core/contracts'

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
 * 聊天使用的稳定浏览器工作区视图模型，包含地址、布局标记和导航舞台。
 * 由浏览器工作区表面钩子返回，用于接入表面和外壳钩子。
 */
export interface ChatBrowserWorkspaceSurfaceModel {
  browserContext: Nullable<BrowserSiteContext>
  browserAutomationMode: BrowserAutomationMode
  browserSiteUrls: string[]
  isBrowserLayoutActive: boolean
  openBrowserHome: () => Promise<void>
  openBrowserLink: (url: string) => void
  selectBrowserSite: (url: string) => void
  stage: BrowserPageStageController
  webviewPartition: string
}
