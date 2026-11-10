// 浏览器只贡献资源舞台及局部工具栏，聊天布局与执行生命周期归共用工作台。
import { lazy, type ReactElement, type ReactNode, Suspense, useEffect, useState } from 'react'
import { useLatest, useMemoizedFn } from 'ahooks'

import { Log, toNullable } from '@velaros-ai/velaros/core'

import {
  BrowserArtifactsWindowFrameName,
  BrowserUserScriptsWindowFrameName,
} from '@shared/constants/windows'
import { ChatPopoutWindow } from '@/features/chat/surfaces/ChatPopoutWindow'
import { useStableGlobalMessageTranslate } from '@/hooks/useStableMessaging'
import { translateAppErrorMessage } from '@/i18n/core/errorMessage'

import type { ChatBrowserWorkspaceSurfaceModel } from './hooks/useChatBrowserWorkspaceSurface'

import styles from '@/styles/features/browser/BrowserStageModule.module.css'

const LazyBrowserHeaderControls = lazy(async () =>
  import('./chrome/BrowserHeaderControls').then((module) => ({
    default: module.BrowserHeaderControls,
  }))
)
const LazyBrowserWorkspaceArtifactsPanel = lazy(async () =>
  import('./panels/BrowserWorkspaceArtifactsPanel').then((module) => ({
    default: module.BrowserWorkspaceArtifactsPanel,
  }))
)
const LazyBrowserUserScriptsPanel = lazy(async () =>
  import('./panels/BrowserUserScriptsPanel').then((module) => ({
    default: module.BrowserUserScriptsPanel,
  }))
)
const LazyBrowserWorkspaceStage = lazy(async () =>
  import('./workspace/BrowserWorkspaceStage').then((module) => ({
    default: module.BrowserWorkspaceStage,
  }))
)

const log = Log.tag('browser-stage-module')

export interface ChatBrowserStageSurfaceProps {
  browserSurface: ChatBrowserWorkspaceSurfaceModel
  isWorkspaceMutating: boolean
  sessionId: string
  stageToolbarSlot?: ReactNode
  onCurrentBrowserUrlChange?: (url: Nullable<string>) => void
  onRequestedBrowserWorkspacePathConsumed?: () => void
  requestedBrowserWorkspacePath?: LooseOptional<string>
}

export function ChatBrowserStageSurface({
  browserSurface,
  isWorkspaceMutating,
  sessionId,
  stageToolbarSlot,
  onCurrentBrowserUrlChange,
  onRequestedBrowserWorkspacePathConsumed,
  requestedBrowserWorkspacePath = null,
}: ChatBrowserStageSurfaceProps): ReactElement {
  const { locale, messageLatest, t, tLatest } = useStableGlobalMessageTranslate()
  const localeLatest = useLatest(locale)
  const [artifactsWindow, setArtifactsWindow] = useState<Nullable<number>>(null)
  const [userScriptsWindow, setUserScriptsWindow] = useState<Nullable<number>>(null)
  const stage = browserSurface.stage

  const handleOpenBrowserHome = useMemoizedFn(async (): Promise<void> => {
    try {
      await browserSurface.openBrowserHome()
    } catch (error) {
      log.caught('退出浏览器页面失败', error, { sessionId })
      if (error instanceof Error && error.name === 'AbortError') return
      messageLatest.current.error({
        title: tLatest.current('workspace.operationFailed'),
        description: translateAppErrorMessage(localeLatest.current, error),
      })
    }
  })
  const onReload = useMemoizedFn((): void => {
    void stage.navigate('reload')
  })

  useEffect(() => {
    onCurrentBrowserUrlChange?.(toNullable(stage.addressUrl ?? browserSurface.browserContext?.url))
  }, [browserSurface.browserContext?.url, stage.addressUrl, onCurrentBrowserUrlChange])

  useEffect(() => {
    if (requestedBrowserWorkspacePath?.trim()) setArtifactsWindow((request) => (request ?? 0) + 1)
  }, [requestedBrowserWorkspacePath])

  const toolbar = (
    <Suspense fallback={null}>
      <LazyBrowserHeaderControls
        controller={stage}
        browserSiteUrls={browserSurface.browserSiteUrls}
        isSwitchingBrowserSite={stage.isNavigating || isWorkspaceMutating}
        onSelectBrowserSite={browserSurface.selectBrowserSite}
        onOpenBrowserHome={handleOpenBrowserHome}
        onNavigateAddress={browserSurface.openBrowserLink}
        onOpenArtifactsWindow={() => setArtifactsWindow((request) => (request ?? 0) + 1)}
        onOpenUserScriptsWindow={() => setUserScriptsWindow((request) => (request ?? 0) + 1)}
        persistentAction={stageToolbarSlot}
      />
    </Suspense>
  )

  return (
    <>
      <div className={styles.root} data-tour-id="browser-main-pane">
        <Suspense fallback={null}>
          <LazyBrowserWorkspaceStage
            viewportRef={stage.viewportRef}
            webviewRef={stage.webviewRef}
            currentUrl={toNullable(stage.addressUrl ?? browserSurface.browserContext?.url)}
            currentUrlLabel={stage.addressLabel}
            fitViewportWidth
            hasPresentedPage={Boolean(stage.pageState.url)}
            isNavigating={stage.isNavigating}
            isPagePending={stage.isPagePending}
            isSettingViewport={stage.isSettingViewport}
            isZooming={stage.isZooming}
            isZoomOverlayVisible={stage.isZoomOverlayVisible}
            pageZoomFactor={stage.pageZoomFactor}
            viewport={stage.pageState.viewport}
            browserViewMode={stage.browserViewMode}
            presentationError={stage.presentationError}
            screenshotShutter={stage.screenshotShutter}
            onScreenshotShutterDone={stage.dismissScreenshotShutter}
            captureFreeze={stage.captureFreeze}
            onCaptureFreezeShown={stage.confirmCaptureFreeze}
            toolbarSlot={toolbar}
            webviewPartition={browserSurface.webviewPartition}
            onNavigateAddress={browserSurface.openBrowserLink}
            onReload={onReload}
            onPageZoom={stage.setPageZoom}
            onViewportResize={stage.setViewport}
          />
        </Suspense>
      </div>
      {artifactsWindow !== null && (
        <ChatPopoutWindow
          title={t('browser.workspaceArtifacts')}
          windowName={BrowserArtifactsWindowFrameName}
          focusRequest={artifactsWindow}
          onClose={() => setArtifactsWindow(null)}
        >
          <Suspense fallback={null}>
            <LazyBrowserWorkspaceArtifactsPanel
              sessionId={sessionId}
              requestedPath={requestedBrowserWorkspacePath}
              onRequestedPathConsumed={onRequestedBrowserWorkspacePathConsumed}
            />
          </Suspense>
        </ChatPopoutWindow>
      )}
      {userScriptsWindow !== null && (
        <ChatPopoutWindow
          title={t('browser.userScripts')}
          windowName={BrowserUserScriptsWindowFrameName}
          focusRequest={userScriptsWindow}
          onClose={() => setUserScriptsWindow(null)}
        >
          <Suspense fallback={null}>
            <LazyBrowserUserScriptsPanel
              sessionId={sessionId}
              currentUrl={toNullable(stage.addressUrl ?? browserSurface.browserContext?.url)}
            />
          </Suspense>
        </ChatPopoutWindow>
      )}
    </>
  )
}
