import { lazy, type ReactElement, Suspense, useMemo } from 'react'

import type { BrowserElementSelection } from '@velaros/core/types'

import {
  useChatBrowserWorkspaceSurface,
  type UseChatBrowserWorkspaceSurfaceOptions,
} from '@hooks/chat/browser/useChatBrowserWorkspaceSurface'
import { useMemoizedFn } from '@hooks/generic'

import {
  ChatBrowserStageSurface,
  type ChatBrowserStageSurfaceProps,
} from './ChatBrowserStageSurface'

const LazyBrowserElementPickerButton = lazy(async () =>
  import('@components/chat/browser/chrome/BrowserElementPickerButton').then((module) => ({
    default: module.BrowserElementPickerButton,
  }))
)
const LazyBrowserSaveRecipeStepButton = lazy(async () =>
  import('@components/chat/browser/chrome/BrowserSaveRecipeStepButton').then((module) => ({
    default: module.BrowserSaveRecipeStepButton,
  }))
)

export interface ChatBrowserStageEntryPointProps
  extends Omit<
      ChatBrowserStageSurfaceProps,
      'browserSurface' | 'onExitBrowserWorkspace' | 'stageToolbarSlot'
    >,
    UseChatBrowserWorkspaceSurfaceOptions {
  forceBrowserLayoutActive?: boolean
  browserElementSelection?: LooseOptional<BrowserElementSelection>
  onBrowserElementPicked: (selection: BrowserElementSelection) => void
  onBrowserStartPageClose?: () => void
  onBrowserWorkspaceExited?: () => void
}

export function ChatBrowserStageEntryPoint({
  browserContext,
  enterBrowserSite,
  leaveBrowserSite,
  persistedBrowserNavigationHistory,
  persistedBrowserNavigationHistoryIndex,
  persistedBrowserSiteUrls,
  forceBrowserLayoutActive = false,
  browserElementSelection = null,
  onBrowserElementPicked,
  onBrowserStartPageClose,
  onBrowserWorkspaceExited,
  isWorkspaceMutating,
  sessionId,
  ...surfaceProps
}: ChatBrowserStageEntryPointProps): ReactElement {
  const baseBrowserSurface = useChatBrowserWorkspaceSurface({
    browserContext,
    enterBrowserSite,
    leaveBrowserSite,
    persistedBrowserNavigationHistory,
    persistedBrowserNavigationHistoryIndex,
    persistedBrowserSiteUrls,
    sessionId,
  })
  const browserSurface = useMemo(
    () =>
      forceBrowserLayoutActive && !baseBrowserSurface.isBrowserLayoutActive
        ? { ...baseBrowserSurface, isBrowserLayoutActive: true }
        : baseBrowserSurface,
    [baseBrowserSurface, forceBrowserLayoutActive]
  )
  const handleExitBrowserWorkspace = useMemoizedFn(async (): Promise<void> => {
    onBrowserStartPageClose?.()
    if (browserSurface.browserContext) {
      await browserSurface.openBrowserHome()
    }
    onBrowserWorkspaceExited?.()
  })
  const stageToolbarSlot = (
    <Suspense fallback={null}>
      <LazyBrowserElementPickerButton
        stage={browserSurface.stage}
        disabled={isWorkspaceMutating}
        onPicked={onBrowserElementPicked}
      />
      <LazyBrowserSaveRecipeStepButton
        sessionId={sessionId}
        selection={toNullable(browserElementSelection)}
        disabled={isWorkspaceMutating}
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
      onExitBrowserWorkspace={handleExitBrowserWorkspace}
    />
  )
}
