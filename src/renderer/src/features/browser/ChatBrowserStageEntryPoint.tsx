import { lazy, type ReactElement, Suspense } from 'react'

import type { BrowserElementSelection } from '@velaros-ai/capabilities/browser/contracts'

import {
  useChatBrowserWorkspaceSurface,
  type UseChatBrowserWorkspaceSurfaceOptions,
} from './hooks/useChatBrowserWorkspaceSurface'
import { BrowserStageModule, type BrowserStageModuleProps } from './BrowserStageModule'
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
    Omit<BrowserStageModuleProps, 'browserSurface' | 'stageToolbarSlot'>,
    UseChatBrowserWorkspaceSurfaceOptions {
  onBrowserElementPicked: (selection: BrowserElementSelection) => void
  workspaceLayout?: Pick<
    ChatBrowserStageSurfaceProps,
    | 'chatPane'
    | 'fullChatPane'
    | 'chromeState'
    | 'debugPane'
    | 'initialBrowserSideChatOpen'
    | 'sideChatNavigatorAvailable'
    | 'onOpenBrowserHome'
  >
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
  workspaceLayout,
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

  const commonProps = {
    ...surfaceProps,
    browserSurface,
    isWorkspaceMutating,
    sessionId,
    stageToolbarSlot,
  }
  return workspaceLayout ? (
    <ChatBrowserStageSurface {...commonProps} {...workspaceLayout} isBrowserLayoutActive />
  ) : (
    <BrowserStageModule {...commonProps} />
  )
}
