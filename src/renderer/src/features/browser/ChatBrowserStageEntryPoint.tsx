import { lazy, type ReactElement, Suspense } from 'react'

import type { BrowserElementSelection } from '@velaros-ai/capabilities/browser/contracts'

import {
  useChatBrowserWorkspaceSurface,
  type UseChatBrowserWorkspaceSurfaceOptions,
} from './hooks/useChatBrowserWorkspaceSurface'
import {
  ChatBrowserStageSurface,
  type ChatBrowserStageSurfaceProps,
} from './ChatBrowserStageSurface'

const LazyBrowserElementPickerButton = lazy(async () =>
  import('./chrome/BrowserElementPickerButton').then((module) => ({
    default: module.BrowserElementPickerButton,
  }))
)

interface ChatBrowserStageEntryPointProps
  extends
    Omit<ChatBrowserStageSurfaceProps, 'browserSurface' | 'stageToolbarSlot'>,
    UseChatBrowserWorkspaceSurfaceOptions {
  onBrowserElementPicked: (selection: BrowserElementSelection) => void
}

export function ChatBrowserStageEntryPoint({
  browserContext,
  enterBrowserSite,
  leaveBrowserSite,
  persistedBrowserNavigationHistory,
  persistedBrowserNavigationHistoryIndex,
  persistedBrowserSiteUrls,
  onBrowserElementPicked,
  onScreenshotCaptured,
  isWorkspaceMutating,
  sessionId,
  ...surfaceProps
}: ChatBrowserStageEntryPointProps): ReactElement {
  const browserSurface = useChatBrowserWorkspaceSurface({
    browserContext,
    enterBrowserSite,
    leaveBrowserSite,
    persistedBrowserNavigationHistory,
    persistedBrowserNavigationHistoryIndex,
    persistedBrowserSiteUrls,
    sessionId,
    onScreenshotCaptured,
  })
  const stageToolbarSlot = (
    <Suspense fallback={null}>
      <LazyBrowserElementPickerButton
        stage={browserSurface.stage}
        disabled={isWorkspaceMutating}
        onPicked={onBrowserElementPicked}
      />
    </Suspense>
  )

  return (
    <ChatBrowserStageSurface
      {...surfaceProps}
      browserSurface={browserSurface}
      isWorkspaceMutating={isWorkspaceMutating}
      sessionId={sessionId}
      stageToolbarSlot={stageToolbarSlot}
    />
  )
}
