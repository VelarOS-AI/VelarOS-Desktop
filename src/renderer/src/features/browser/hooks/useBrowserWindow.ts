import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { DesktopBrowserSessionState } from '@velaros/ipc'
import { useMemoizedFn } from 'ahooks'

import type {
  BrowserPageNavigationOptions,
  BrowserPageZoomOptions,
  BrowserViewportOptions,
} from '@velaros-ai/capabilities/browser/contracts'
import { browserAddress } from '@velaros-ai/capabilities/browser/renderer'
import { Log } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'
import { Result } from '@velaros-ai/velaros/core/result'

import { useAppConfig } from '@/hooks/app/provider/AppConfigProvider'
import { translateAppErrorMessage } from '@/i18n/core/errorMessage'
import { useI18n } from '@/i18n/core/I18nContext'
import { rendererIpc } from '@/ipc'

import type { BrowserViewMode } from '../chrome/browserViewportModes'
import type { BrowserScreenshotShutter } from '../workspace/BrowserScreenshotShutter'

const log = Log.tag('BrowserWindow')

function sameViewport(
  left: Nullable<BrowserViewportOptions>,
  right: Nullable<BrowserViewportOptions>
): boolean {
  return (
    left?.width === right?.width &&
    left?.height === right?.height &&
    !!left?.mobile === !!right?.mobile
  )
}

/** 窗口只保存展示意图；页面、视口和缩放的实际状态始终来自 Main。 */
export function useBrowserWindow(sessionId: string) {
  const { t, locale } = useI18n()
  const { browser } = useAppConfig()
  const [state, setState] = useState<Nullable<DesktopBrowserSessionState>>(null)
  const [error, setError] = useState<Nullable<string>>(null)
  const [viewMode, setViewMode] = useState<Nullable<BrowserViewMode>>('fullscreen')
  const [isSettingViewport, setIsSettingViewport] = useState(false)
  const [screenshotShutter, setScreenshotShutter] =
    useState<Nullable<BrowserScreenshotShutter>>(null)
  const screenshotSequence = useRef(0)
  const expectedViewport = useRef<Nullable<BrowserViewportOptions>>(null)
  const mounted = useRef(true)

  const reportError = useMemoizedFn((error: unknown): void => {
    log.caught('Browser window operation failed', error)
    if (mounted.current) setError(translateAppErrorMessage(locale, error))
  })
  const applyState = useMemoizedFn((next: DesktopBrowserSessionState): void => {
    if (!mounted.current) return
    if (
      next.viewport &&
      state?.viewport &&
      !sameViewport(next.viewport, state.viewport) &&
      !sameViewport(next.viewport, expectedViewport.current)
    ) {
      expectedViewport.current = null
      setViewMode(null)
    }
    setState(next)
    setError(next.error)
    document.title = next.title
      ? `${next.title} · ${t('browser.windowTitle')}`
      : t('browser.windowTitle')
  })
  const refresh = useCallback(async (): Promise<void> => {
    applyState(Result.unwrap(await rendererIpc.browser.getSessionState(sessionId)))
  }, [applyState, sessionId])
  const perform = useMemoizedFn(async (action: () => Promise<void>): Promise<boolean> => {
    setError(null)
    try {
      await action()
      return true
      // @arch-guard:suspend code-style/require-error-logging 理由：reportError 统一记录日志并向当前窗口交付错误。
    } catch (error) {
      reportError(error)
      return false
    }
  })

  useEffect(() => {
    mounted.current = true
    const read = (): void => {
      void refresh().catch(reportError)
    }
    const release = rendererIpc.browser.onBrowserSiteChanged((event) => {
      if (event.sessionId === sessionId) applyState(event.state)
    })
    window.addEventListener('focus', read)
    read()
    return () => {
      mounted.current = false
      release()
      window.removeEventListener('focus', read)
    }
  }, [applyState, refresh, reportError, sessionId])

  const setViewport = useMemoizedFn(
    async (mode: Nullable<BrowserViewMode>, viewport: BrowserViewportOptions): Promise<void> => {
      expectedViewport.current = viewport
      setViewMode(mode)
      setIsSettingViewport(true)
      try {
        const applied = await perform(async () => {
          Result.unwrap(await rendererIpc.browser.setBrowserViewport(sessionId, viewport))
          await refresh()
        })
        if (!applied) {
          expectedViewport.current = null
          setViewMode(null)
        }
      } finally {
        if (mounted.current) setIsSettingViewport(false)
      }
    }
  )
  const dismissScreenshot = useMemoizedFn((id: number): void => {
    setScreenshotShutter((current) => (current?.id === id ? null : current))
  })

  const actions = useMemo(
    () => ({
      openAddress: (input: string): Promise<boolean> =>
        perform(async () => {
          const text = input.trim()
          if (!text) return
          let url = browserAddress.resolveNavigationInput(text)
          if (!url) {
            if (!browser.config) throw new AppError('UNAVAILABLE', t('errors.config.notReady'))
            url = browserAddress.resolveSearchOrNavigationInput(text, browser.config.searchEngine)
          }
          if (url)
            applyState(Result.unwrap(await rendererIpc.browser.enterBrowserSite(sessionId, url)))
        }),
      navigate: (options: BrowserPageNavigationOptions): Promise<boolean> =>
        perform(async () => {
          Result.unwrap(await rendererIpc.browser.navigateBrowserPage(sessionId, options))
          await refresh()
        }),
      home: (): Promise<boolean> =>
        perform(async () => {
          applyState(Result.unwrap(await rendererIpc.browser.openBrowserHome(sessionId)))
        }),
      setViewMode: setViewport,
      resizeViewport: (viewport: BrowserViewportOptions): Promise<void> =>
        setViewport(null, viewport),
      zoom: (options: BrowserPageZoomOptions): Promise<boolean> =>
        perform(async () => {
          Result.unwrap(await rendererIpc.browser.setBrowserPageZoom(sessionId, options))
          await refresh()
        }),
      captureScreenshot: async (): Promise<void> => {
        const id = ++screenshotSequence.current
        setScreenshotShutter({ id, sessionId, screenshot: null, addedToComposer: false })
        const captured = await perform(async () => {
          const screenshot = Result.unwrap(
            await rendererIpc.browser.captureBrowserPageScreenshot(sessionId, {
              fullPage: false,
              waitForNetworkIdle: false,
              waitForDomStable: false,
            })
          )
          if (mounted.current)
            setScreenshotShutter((current) =>
              current?.id === id ? { ...current, screenshot } : current
            )
        })
        if (!captured && mounted.current) dismissScreenshot(id)
      },
    }),
    [applyState, browser.config, dismissScreenshot, perform, refresh, sessionId, setViewport, t]
  )

  return {
    state,
    error,
    viewMode,
    isSettingViewport,
    isCapturing: screenshotShutter?.screenshot === null,
    screenshotShutter,
    dismissScreenshot,
    actions,
    reportError,
  }
}

export type BrowserWindowActions = ReturnType<typeof useBrowserWindow>['actions']
