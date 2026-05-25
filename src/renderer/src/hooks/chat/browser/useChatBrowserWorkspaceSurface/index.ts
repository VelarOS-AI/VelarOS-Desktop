/**
 * Browser workspace slice for chat — dependency tree:
 *
 *   useChatBrowserWorkspaceSurface
 *   ├─ useMemo (`deriveChatBrowserSiteUrls`)
 *   ├─ useMemoizedFn (open/select → enterBrowserSite)
 *   └─ useBrowserPageStage
 */

import { useMemo } from 'react'

import { deriveChatBrowserSiteUrls } from '@hooks/chat/browser/chatBrowserWorkspaceDerived'
import { useBrowserPageStage } from '@hooks/chat/browser/useBrowserPageStage'
import type {
  ChatBrowserWorkspaceSurfaceModel,
  UseChatBrowserWorkspaceSurfaceOptions,
} from '@hooks/chat/browser/useChatBrowserWorkspaceSurface/types'
import { useMemoizedFn } from '@hooks/generic'
import { createChatSessionWebviewPartition } from '@utils/browser/browserSessionPartition.utils'

export type {
  ChatBrowserWorkspaceSurfaceModel,
  UseChatBrowserWorkspaceSurfaceOptions,
  UseChatBrowserWorkspaceSurfaceReturn,
} from '@hooks/chat/browser/useChatBrowserWorkspaceSurface/types'

export function useChatBrowserWorkspaceSurface({
  browserContext,
  enterBrowserSite,
  leaveBrowserSite,
  persistedBrowserNavigationHistory,
  persistedBrowserNavigationHistoryIndex,
  persistedBrowserSiteUrls,
  sessionId,
}: UseChatBrowserWorkspaceSurfaceOptions): ChatBrowserWorkspaceSurfaceModel {
  const browserSiteUrls = useMemo(
    () => deriveChatBrowserSiteUrls(browserContext, persistedBrowserSiteUrls),
    [browserContext, persistedBrowserSiteUrls]
  )
  const webviewPartition = useMemo(
    () => createChatSessionWebviewPartition(sessionId),
    [sessionId]
  )
  const browserNavigationHistory = {
    entries: persistedBrowserNavigationHistory,
    index: persistedBrowserNavigationHistoryIndex,
  }
  const stage = useBrowserPageStage({
    sessionId,
    browserContext,
    navigationHistory: browserNavigationHistory,
    onExit: leaveBrowserSite,
  })
  const openOrSelectBrowserSite = useMemoizedFn((url: string): void => {
    void enterBrowserSite(url)
  })

  return {
    browserContext,
    browserSiteUrls,
    isBrowserLayoutActive: !!browserContext,
    openBrowserLink: openOrSelectBrowserSite,
    selectBrowserSite: openOrSelectBrowserSite,
    stage,
    webviewPartition,
  }
}
