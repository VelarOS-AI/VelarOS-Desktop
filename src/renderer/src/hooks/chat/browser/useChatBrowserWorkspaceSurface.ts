import { useCallback, useMemo } from 'react'
import type {
  BrowserNavigationHistoryEntry,
  BrowserSiteContext,
} from '@shared/types'
import {
  useBrowserPageStage,
  type BrowserPageStageController,
} from '@/hooks/chat/browser/useBrowserPageStage'
import { normalizeBrowserWorkspaceUrls } from '@/components/business'

interface UseChatBrowserWorkspaceSurfaceOptions {
  browserContext: BrowserSiteContext | null
  enterBrowserSite: (url: string) => Promise<void>
  leaveBrowserSite: () => Promise<void>
  persistedBrowserNavigationHistory: BrowserNavigationHistoryEntry[]
  persistedBrowserNavigationHistoryIndex: number
  persistedBrowserSiteUrls: string[]
  sessionId: string
}

interface UseChatBrowserWorkspaceSurfaceReturn {
  browserContext: BrowserSiteContext | null
  browserSiteUrls: string[]
  isBrowserLayoutActive: boolean
  openBrowserLink: (url: string) => void
  selectBrowserSite: (url: string) => void
  stage: BrowserPageStageController
}

export function useChatBrowserWorkspaceSurface({
  browserContext,
  enterBrowserSite,
  leaveBrowserSite,
  persistedBrowserNavigationHistory,
  persistedBrowserNavigationHistoryIndex,
  persistedBrowserSiteUrls,
  sessionId,
}: UseChatBrowserWorkspaceSurfaceOptions): UseChatBrowserWorkspaceSurfaceReturn {
  const browserSiteUrls = useMemo(
    () =>
      normalizeBrowserWorkspaceUrls([
        browserContext?.url ?? null,
        ...persistedBrowserSiteUrls,
      ]),
    [browserContext?.url, persistedBrowserSiteUrls]
  )
  const browserNavigationHistory = useMemo(
    () => ({
      entries: persistedBrowserNavigationHistory,
      index: persistedBrowserNavigationHistoryIndex,
    }),
    [persistedBrowserNavigationHistory, persistedBrowserNavigationHistoryIndex]
  )
  const stage = useBrowserPageStage({
    sessionId,
    browserContext,
    navigationHistory: browserNavigationHistory,
    onExit: leaveBrowserSite,
  })
  const openBrowserLink = useCallback(
    (url: string): void => {
      void enterBrowserSite(url)
    },
    [enterBrowserSite]
  )
  const selectBrowserSite = useCallback(
    (url: string): void => {
      void enterBrowserSite(url)
    },
    [enterBrowserSite]
  )

  return {
    browserContext,
    browserSiteUrls,
    isBrowserLayoutActive: !!browserContext,
    openBrowserLink,
    selectBrowserSite,
    stage,
  }
}
