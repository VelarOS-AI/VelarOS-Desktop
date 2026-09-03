/**
 * 聊天浏览器工作区切片依赖树：
 *
 *   useChatBrowserWorkspaceSurface
 *   ├─ useMemo (`deriveChatBrowserSiteUrls`)
 *   ├─ useMemoizedFn (open/select → enterBrowserSite)
 *   └─ useBrowserPageStage
 */

import { useMemo } from 'react'

import { useAppConfig } from '@hooks/app/provider/AppConfigProvider'
import { useMemoizedFn } from '@hooks/generic'

import { createChatSessionWebviewPartition } from '../../../../utils/browser/browserSessionPartition.utils'
import { deriveChatBrowserSiteUrls } from '../chatBrowserWorkspaceDerived'
import { useBrowserPageStage } from '../useBrowserPageStage'

import type {
  ChatBrowserWorkspaceSurfaceModel,
  UseChatBrowserWorkspaceSurfaceOptions,
} from './types'

export type {
  ChatBrowserWorkspaceSurfaceModel,
  UseChatBrowserWorkspaceSurfaceOptions,
} from './types'

export function useChatBrowserWorkspaceSurface({
  browserContext,
  enterBrowserSite,
  leaveBrowserSite,
  persistedBrowserNavigationHistory,
  persistedBrowserNavigationHistoryIndex,
  persistedBrowserSiteUrls,
  sessionId,
  onScreenshotCaptured,
}: UseChatBrowserWorkspaceSurfaceOptions): ChatBrowserWorkspaceSurfaceModel {
  const {
    browser: { config: browserConfig },
  } = useAppConfig()
  // member=session：会话即工作区，浏览器表面的 scope key 就是 sessionId（不再有第二级分区）。
  const browserSurfaceScopeId = sessionId
  const browserSiteUrls = useMemo(
    () => deriveChatBrowserSiteUrls(browserContext, persistedBrowserSiteUrls),
    [browserContext, persistedBrowserSiteUrls]
  )
  const webviewPartition = useMemo(
    () => createChatSessionWebviewPartition(browserSurfaceScopeId),
    [browserSurfaceScopeId]
  )
  const browserNavigationHistory = {
    entries: persistedBrowserNavigationHistory,
    index: persistedBrowserNavigationHistoryIndex,
  }
  const stage = useBrowserPageStage({
    sessionId,
    scopeId: browserSurfaceScopeId,
    browserContext,
    browserAutomationMode: browserConfig.automationMode,
    navigationHistory: browserNavigationHistory,
    onExit: leaveBrowserSite,
    onScreenshotCaptured,
  })
  const openOrSelectBrowserSite = useMemoizedFn((url: string): void => {
    if (browserContext) {
      void stage.navigate('goto', url)
      return
    }

    void enterBrowserSite(url)
  })
  const openBrowserHome = useMemoizedFn(async (): Promise<void> => {
    await leaveBrowserSite()
  })

  return {
    browserContext,
    browserAutomationMode: browserConfig.automationMode,
    browserSiteUrls,
    isBrowserLayoutActive: !!browserContext,
    openBrowserHome,
    openBrowserLink: openOrSelectBrowserSite,
    selectBrowserSite: openOrSelectBrowserSite,
    stage,
    webviewPartition,
  }
}
