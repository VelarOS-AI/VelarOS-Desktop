import { lazy, type ReactElement, Suspense, useEffect, useRef, useState } from 'react'
import type { DesktopBrowserPageCaptureFreezeEvent } from '@velaros/ipc'

import { Log } from '@velaros-ai/velaros/core'
import { Result } from '@velaros-ai/velaros/core/result'

import { useI18n } from '@/i18n/core/I18nContext'
import { rendererIpc } from '@/ipc'

import { BrowserHeaderControls, type BrowserWindowPanel } from './chrome/BrowserHeaderControls'
import { resolveBrowserViewportMode } from './chrome/browserViewportModes'
import { useBrowserWindow } from './hooks/useBrowserWindow'
import { BrowserWorkspaceStage } from './workspace/BrowserWorkspaceStage'

import styles from '@/styles/features/browser/BrowserWindowPage.module.css'
import stageStyles from '@/styles/features/browser/BrowserWorkspaceStage.module.css'

const BrowserUserScriptsPanel = lazy(async () =>
  import('./panels/BrowserUserScriptsPanel').then((module) => ({
    default: module.BrowserUserScriptsPanel,
  }))
)
const BrowserWorkspaceArtifactsPanel = lazy(async () =>
  import('./panels/BrowserWorkspaceArtifactsPanel').then((module) => ({
    default: module.BrowserWorkspaceArtifactsPanel,
  }))
)

/** 独立窗口保留原浏览器展示，不恢复工作区或聊天运行时。 */
export function BrowserWindowPage(): ReactElement {
  const route = new URL(globalThis.location.hash.slice(1), 'http://velaros.local')
  const sessionId = route.searchParams.get('sessionId')!
  const panel = route.searchParams.get('panel')
  if (panel === 'scripts' || panel === 'artifacts')
    return <BrowserPanelWindow sessionId={sessionId} panel={panel} />
  return <BrowserPage sessionId={sessionId} />
}

function BrowserPage({ sessionId }: { sessionId: string }): ReactElement {
  const controller = useBrowserWindow(sessionId)
  const viewportRef = useRef<HTMLDivElement>(null)
  const [menuOpen, setMenuOpen] = useState(false)
  const [freeze, setFreeze] = useState<Nullable<DesktopBrowserPageCaptureFreezeEvent>>(null)
  const { state, actions } = controller

  useEffect(
    () =>
      rendererIpc.browser.onBrowserPageCaptureFreeze((event) => {
        if (event.sessionId === sessionId) setFreeze(event.frame ? event : null)
      }),
    [sessionId]
  )

  const openPanel = (panel: BrowserWindowPanel): void => {
    void rendererIpc.browser
      .showBrowserPanelWindow(sessionId, panel)
      .then(Result.unwrap)
      .catch(controller.reportError)
  }
  return (
    <main className={`${stageStyles.root} ${styles.page}`}>
      <div className={stageStyles.stageToolbar}>
        <BrowserHeaderControls
          state={state}
          viewportRef={viewportRef}
          mode={controller.viewMode ?? resolveBrowserViewportMode(state?.viewport ?? null)}
          isSettingViewport={controller.isSettingViewport}
          isCapturing={controller.isCapturing}
          actions={actions}
          menuOpen={menuOpen}
          onMenuOpenChange={setMenuOpen}
          onOpenPanel={openPanel}
        />
        {controller.error && !state?.error && (
          <span className={styles.operationError} role="alert" title={controller.error}>
            {controller.error}
          </span>
        )}
      </div>
      <BrowserWorkspaceStage
        sessionId={sessionId}
        viewportRef={viewportRef}
        state={state}
        mode={controller.viewMode}
        error={state?.error ?? null}
        overlay={menuOpen}
        isSettingViewport={controller.isSettingViewport}
        freeze={freeze}
        screenshotShutter={controller.screenshotShutter}
        onScreenshotShutterDone={controller.dismissScreenshot}
        actions={actions}
        onError={controller.reportError}
      />
    </main>
  )
}

/** 面板窗口只读取当前站点，不触发主浏览器的布局或展示操作。 */
function BrowserPanelWindow({
  sessionId,
  panel,
}: {
  sessionId: string
  panel: BrowserWindowPanel
}): ReactElement {
  const { t } = useI18n()
  const [currentUrl, setCurrentUrl] = useState('')
  useEffect(() => {
    document.title = t(panel === 'scripts' ? 'browser.userScripts' : 'browser.workspaceArtifacts')
    let active = true
    const release = rendererIpc.browser.onBrowserSiteChanged((event) => {
      if (event.sessionId === sessionId) setCurrentUrl(event.state.url)
    })
    void rendererIpc.browser
      .getSessionState(sessionId)
      .then((result) => {
        const state = Result.unwrap(result)
        if (active) setCurrentUrl(state.url)
      })
      .catch((error: unknown) =>
        Log.tag('BrowserPanelWindow').caught('Failed to read browser panel site', error)
      )
    return () => {
      active = false
      release()
    }
  }, [panel, sessionId, t])
  return (
    <main className={styles.page}>
      <Suspense fallback={null}>
        {panel === 'scripts' ? (
          <BrowserUserScriptsPanel sessionId={sessionId} currentUrl={currentUrl} />
        ) : (
          <BrowserWorkspaceArtifactsPanel sessionId={sessionId} />
        )}
      </Suspense>
    </main>
  )
}
