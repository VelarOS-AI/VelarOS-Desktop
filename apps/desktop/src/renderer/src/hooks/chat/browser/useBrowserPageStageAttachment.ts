// 域：浏览器舞台的**页面附着**（把主进程里的 webContents 挂到当前会话的舞台上）。
//
// **为什么这么绕**：附着是一个「跨进程 + 跨会话切换 + 可重试」的三重竞态点。历史事故是页面
// **持续闪烁**——用陈旧 context 去 attach，attach 又反过来强拉 `loadURL`，两边互相触发形成
// 振荡。所以本文件的形态全部围绕一件事：**永远不要基于过期事实发起或完成一次 attach**。
//
// ## 三道防线（改这些会破什么）
//  1. **`attachKey` 去重**（scope + webContentsId + url 三元组）：
//     - 与 `pendingAttachKeyRef` 相同 → 同一次 attach 正在飞，直接返回（防重入）；
//     - 与 `lastAttachKeyRef` 相同 → 已经是这个状态，**不重复 attach**（这条就是防闪烁的核心：
//       没有它，每次渲染都会重新 attach 一遍，而 attach 会改 URL，改 URL 又触发渲染）。
//  2. **完成时回查身份**：`await` 回来后必须重新比对 `sessionIdRef` / `scopeIdRef`——用户在这
//     几百毫秒里可能已经切了会话，把结果写进新会话的舞台就是串台。
//  3. **重试有限且可取消**（`attachRetryTimerRef` / `attachRetryAttemptsRef`）：主进程的
//     webContents 可能还没就绪；无限重试会在页面永久不可用时变成后台风扇。
//
// **attach 只做附着，不做导航**：URL 由用户/工具驱动，附着方向单向。让 attach 去"顺便纠正
// URL"正是当初振荡的起点。
import { type MutableRefObject, type RefObject, useCallback, useRef } from 'react'
import type {
  BrowserAutomationMode,
  BrowserNavigationHistoryRestore,
  BrowserPageWindowState,
  BrowserViewportOptions,
} from '@velaros-ai/browser/core/contracts'
import { isPositiveNumber, isPresent, Log, optionalWhen } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import { Result } from '@velaros-ai/core/result'
import type { TimerLease } from '@velaros-ai/core/utils/TimerScope'

import type {
  BrowserPageDisplayState,
  BrowserWebviewElement,
} from '@hooks/chat/browser/browserPageStage.shared'
import { resolveBrowserViewportIntentRestore } from '@hooks/chat/browser/browserViewportIntent'
import { useLatest, useTimerScope } from '@hooks/generic'
import { resolveBrowserNavigationInput } from '@utils/browser/browserAddress.utils'
import { rendererIpc } from '@/ipc'

const log = Log.tag('browser-page-stage-attachment')

function isCurrentBrowserPresentationTarget(
  requestedUrl: Nullable<string>,
  currentUrl: Nullable<string>
): boolean {
  return resolveBrowserNavigationInput(requestedUrl) === resolveBrowserNavigationInput(currentUrl)
}

export interface UseBrowserPageStageAttachmentOptions {
  sessionId: string
  scopeId: string
  hasBrowserContext: boolean
  browserAutomationMode: BrowserAutomationMode
  browserUrl: Nullable<string>
  webviewRef: RefObject<Nullable<BrowserWebviewElement>>
  viewportIntentRef: MutableRefObject<Nullable<BrowserViewportOptions>>
  navigationHistory?: BrowserNavigationHistoryRestore
  setPageState: (state: BrowserPageDisplayState) => void
  setPresentationError: (message: Nullable<string>) => void
  beginPagePresenting: () => void
  endPagePresenting: () => void
}

export interface BrowserPageStageAttachment {
  browserUrlRef: MutableRefObject<Nullable<string>>
  pendingAttachKeyRef: MutableRefObject<Nullable<string>>
  lastAttachKeyRef: MutableRefObject<Nullable<string>>
  clearAttachRetry: () => void
  attachBrowserPage: () => Promise<boolean>
  requestAttachBrowserPage: (options?: { showLoading?: boolean }) => void
}

export function useBrowserPageStageAttachment({
  sessionId,
  scopeId,
  hasBrowserContext,
  browserAutomationMode,
  browserUrl,
  webviewRef,
  viewportIntentRef,
  navigationHistory,
  setPageState,
  setPresentationError,
  beginPagePresenting,
  endPagePresenting,
}: UseBrowserPageStageAttachmentOptions): BrowserPageStageAttachment {
  const sessionIdRef = useLatest(sessionId)
  const scopeIdRef = useLatest(scopeId)
  const browserUrlLatest = useLatest(browserUrl)
  const navigationHistoryLatest = useLatest(navigationHistory)

  const timers = useTimerScope('useBrowserPageStageAttachment')
  const attachRetryTimerRef = useRef<TimerLease>(null)
  const attachRetryAttemptsRef = useRef(0)
  const pendingAttachKeyRef = useRef<string>(null)
  const lastAttachKeyRef = useRef<string>(null)
  const browserUrlRef = useRef<string>(null)

  const restoreViewportIntent = useCallback(
    async (state: BrowserPageWindowState): Promise<BrowserPageWindowState> => {
      const viewport = resolveBrowserViewportIntentRestore(
        state.viewport,
        viewportIntentRef.current
      )
      if (!viewport) return state

      const restoredViewport = Result.unwrap(
        await rendererIpc.browser.setBrowserViewport(sessionId, scopeId, viewport)
      )
      return {
        ...state,
        viewport: {
          width: restoredViewport.width,
          height: restoredViewport.height,
        },
      }
    },
    [scopeId, sessionId, viewportIntentRef]
  )

  const clearAttachRetry = useCallback((): void => {
    if (!isPresent(attachRetryTimerRef.current)) return

    attachRetryTimerRef.current.cancel()
    attachRetryTimerRef.current = null
  }, [])

  const attachBrowserPage = useCallback(async (): Promise<boolean> => {
    const targetSessionId = sessionId
    const targetScopeId = scopeId
    const requestedBrowserUrl = browserUrlLatest.current

    if (!hasBrowserContext) return true

    if (browserAutomationMode === 'external') {
      const launchUrl = browserUrlLatest.current?.trim() || undefined
      const attachedState = Result.unwrap(
        await rendererIpc.browser.launchExternalBrowserPage(targetSessionId, targetScopeId, {
          url: launchUrl,
        })
      )

      if (sessionIdRef.current !== targetSessionId || scopeIdRef.current !== targetScopeId)
        return true
      if (!isCurrentBrowserPresentationTarget(requestedBrowserUrl, browserUrlLatest.current))
        return true

      const state = await restoreViewportIntent(attachedState)
      if (sessionIdRef.current !== targetSessionId || scopeIdRef.current !== targetScopeId)
        return true
      if (!isCurrentBrowserPresentationTarget(requestedBrowserUrl, browserUrlLatest.current))
        return true

      setPageState({
        canGoBack: state.canGoBack,
        canGoForward: state.canGoForward,
        url: state.url,
        title: state.title,
        viewport: state.viewport,
      })
      setPresentationError(null)
      return true
    }

    let webContentsId: number | undefined
    try {
      const candidateWebContentsId = webviewRef.current?.getWebContentsId()
      webContentsId = optionalWhen(isPositiveNumber, candidateWebContentsId)
    } catch (error) {
      log.debug('读取 webview webContentsId 失败，等待下一次浏览器挂载', {
        sessionId: targetSessionId,
        error: String(error),
      })
      webContentsId = undefined
    }
    if (!webContentsId) return false

    const attachKey = [targetScopeId, webContentsId, browserUrlRef.current ?? ''].join(':')

    if (pendingAttachKeyRef.current === attachKey) return false
    if (lastAttachKeyRef.current === attachKey) return true

    try {
      pendingAttachKeyRef.current = attachKey
      const attachedState = Result.unwrap(
        await rendererIpc.browser.attachBrowserPage(
          targetSessionId,
          targetScopeId,
          webContentsId,
          navigationHistoryLatest.current || undefined
        )
      )

      if (sessionIdRef.current !== targetSessionId || scopeIdRef.current !== targetScopeId)
        return true
      if (!isCurrentBrowserPresentationTarget(requestedBrowserUrl, browserUrlLatest.current))
        return true

      const state = await restoreViewportIntent(attachedState)
      if (sessionIdRef.current !== targetSessionId || scopeIdRef.current !== targetScopeId)
        return true
      if (!isCurrentBrowserPresentationTarget(requestedBrowserUrl, browserUrlLatest.current))
        return true

      lastAttachKeyRef.current = attachKey
      attachRetryAttemptsRef.current = 0
      setPageState({
        canGoBack: state.canGoBack,
        canGoForward: state.canGoForward,
        url: state.url,
        title: state.title,
        viewport: state.viewport,
      })
      setPresentationError(null)
    } catch (err) {
      if (sessionIdRef.current === targetSessionId && scopeIdRef.current === targetScopeId) {
        setPresentationError(AppError.from(err).message)
      }
      return false
    } finally {
      if (pendingAttachKeyRef.current === attachKey) {
        pendingAttachKeyRef.current = null
      }
    }

    return true
  }, [
    browserAutomationMode,
    browserUrlLatest,
    hasBrowserContext,
    navigationHistoryLatest,
    restoreViewportIntent,
    sessionId,
    sessionIdRef,
    scopeId,
    scopeIdRef,
    setPageState,
    setPresentationError,
    webviewRef,
  ])

  const requestAttachBrowserPage = useCallback(
    (options: { showLoading?: boolean } = {}): void => {
      if (!hasBrowserContext) return

      if (options.showLoading) {
        beginPagePresenting()
      }

      if (isPresent(attachRetryTimerRef.current)) return

      const runAttach = async (): Promise<void> => {
        attachRetryTimerRef.current = null
        const didAttach = await attachBrowserPage()

        if (didAttach) {
          attachRetryAttemptsRef.current = 0
          endPagePresenting()
          return
        }

        if (!hasBrowserContext || attachRetryAttemptsRef.current >= 25) {
          endPagePresenting()
          return
        }

        attachRetryAttemptsRef.current += 1
        attachRetryTimerRef.current = timers.after(
          80,
          () => {
            void runAttach()
          },
          { label: 'browser.attach.retry' }
        )
      }

      attachRetryTimerRef.current = timers.after(
        0,
        () => {
          void runAttach()
        },
        { label: 'browser.attach.initial' }
      )
    },
    [attachBrowserPage, beginPagePresenting, endPagePresenting, hasBrowserContext, timers]
  )

  return {
    browserUrlRef,
    pendingAttachKeyRef,
    lastAttachKeyRef,
    clearAttachRetry,
    attachBrowserPage,
    requestAttachBrowserPage,
  }
}
