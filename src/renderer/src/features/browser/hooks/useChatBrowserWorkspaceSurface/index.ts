/**
 * 聊天浏览器工作区切片依赖树：
 *
 *   useChatBrowserWorkspaceSurface
 *   ├─ useMemo (`deriveChatBrowserSiteUrls`)
 *   ├─ useCallback (open/select → enterBrowserSite)
 *   └─ useBrowserPageStage
 */

import { useCallback, useMemo } from 'react'
import { useLatest } from 'ahooks'

import { Log } from '@velaros-ai/velaros/core'

import { useStableGlobalMessageTranslate } from '@/hooks/useStableMessaging'
import { translateAppErrorMessage } from '@/i18n/core/errorMessage'

import { createChatSessionWebviewPartition } from '../../browserSessionPartition.utils'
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

const log = Log.tag('chat-browser-workspace-surface')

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
  const { locale, messageLatest, tLatest } = useStableGlobalMessageTranslate()
  const localeLatest = useLatest(locale)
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
    navigationHistory: browserNavigationHistory,
    onScreenshotCaptured,
  })
  const { navigate } = stage
  const openOrSelectBrowserSite = useCallback(
    (url: string): void => {
      if (browserContext) {
        void navigate('goto', url)
        return
      }

      void enterBrowserSite(url).catch((error: unknown) => {
        log.caught('进入浏览器工作区失败', error, { sessionId })
        if (error instanceof Error && error.name === 'AbortError') return
        messageLatest.current.error({
          title: tLatest.current('browser.navigationFailed'),
          description: translateAppErrorMessage(localeLatest.current, error),
        })
      })
    },
    [browserContext, enterBrowserSite, localeLatest, messageLatest, navigate, sessionId, tLatest]
  )

  return {
    browserContext,
    browserSiteUrls,
    isBrowserLayoutActive: !!browserContext,
    openBrowserHome: leaveBrowserSite,
    openBrowserLink: openOrSelectBrowserSite,
    selectBrowserSite: openOrSelectBrowserSite,
    stage,
    webviewPartition,
  }
}
