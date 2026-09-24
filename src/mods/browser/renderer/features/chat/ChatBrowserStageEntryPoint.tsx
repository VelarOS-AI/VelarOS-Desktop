import { lazy, type ReactElement, Suspense, useMemo } from 'react'
import type { BrowserElementSelection } from '@velaros-ai/velaros/browser/contracts'
import { toNullable } from '@velaros-ai/core'

import {
  useChatBrowserWorkspaceSurface,
  type UseChatBrowserWorkspaceSurfaceOptions,
} from '../../hooks/chat/browser/useChatBrowserWorkspaceSurface'

import {
  ChatBrowserStageSurface,
  type ChatBrowserStageSurfaceProps,
} from './ChatBrowserStageSurface'

const LazyBrowserElementPickerButton = lazy(async () =>
  import('../../components/chat/browser/chrome/BrowserElementPickerButton').then((module) => ({
    default: module.BrowserElementPickerButton,
  }))
)
const LazyBrowserSaveRecipeStepButton = lazy(async () =>
  import('../../components/chat/browser/chrome/BrowserSaveRecipeStepButton').then((module) => ({
    default: module.BrowserSaveRecipeStepButton,
  }))
)

export interface ChatBrowserStageEntryPointProps
  extends
    Omit<
      ChatBrowserStageSurfaceProps,
      'browserSurface' | 'stageToolbarSlot' | 'stageCollapsibleActions'
    >,
    UseChatBrowserWorkspaceSurfaceOptions {
  forceBrowserLayoutActive?: boolean
  browserElementSelection?: LooseOptional<BrowserElementSelection>
  onBrowserElementPicked: (selection: BrowserElementSelection) => void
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
  onScreenshotCaptured,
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
    onScreenshotCaptured,
  })
  const browserSurface = useMemo(
    () =>
      forceBrowserLayoutActive && !baseBrowserSurface.isBrowserLayoutActive
        ? { ...baseBrowserSurface, isBrowserLayoutActive: true }
        : baseBrowserSurface,
    [baseBrowserSurface, forceBrowserLayoutActive]
  )
  const stageToolbarSlot = (
    <Suspense fallback={null}>
      <LazyBrowserElementPickerButton
        stage={browserSurface.stage}
        disabled={isWorkspaceMutating}
        onPicked={onBrowserElementPicked}
      />
    </Suspense>
  )
  const stageCollapsibleActions = (
    <Suspense fallback={null}>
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
      stageCollapsibleActions={stageCollapsibleActions}
    />
  )
}
