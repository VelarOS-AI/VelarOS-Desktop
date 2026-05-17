import { useCallback, useRef, useState } from 'react'

import type { TimerLease } from '@velaros/core/utils/TimerScope'

import type { BrowserPageWindowState } from '@shared/types'
import { useTimerScope, useUnmount } from '@hooks/generic'

export type BrowserPageDisplayState = Pick<
  BrowserPageWindowState,
  'canGoBack' | 'canGoForward' | 'url' | 'title'
>

export const EmptyBrowserPageState: BrowserPageDisplayState = {
  canGoBack: false,
  canGoForward: false,
  url: null,
  title: null,
}

export const BrowserLoadingMinimumMs = 280

export function getRemainingLoadingDelay(startedAt: number): number {
  if (startedAt <= 0) {
    return 0
  }

  return Math.max(0, BrowserLoadingMinimumMs - (Date.now() - startedAt))
}

export interface BrowserPageStageLoadingMask {
  isPagePresenting: boolean
  isWebviewLoading: boolean
  beginPagePresenting: () => void
  endPagePresenting: () => void
  beginWebviewLoading: () => void
  endWebviewLoading: () => void
  resetPageLoadingState: () => void
}

export function useBrowserPageStageLoadingDelays(): BrowserPageStageLoadingMask {
  const pagePresentingStartedAtRef = useRef(0)
  const timers = useTimerScope('useBrowserPageStageLoadingDelays')
  const pagePresentingClearTimerRef = useRef<TimerLease | null>(null)
  const webviewLoadingStartedAtRef = useRef(0)
  const webviewLoadingClearTimerRef = useRef<TimerLease | null>(null)

  const [isPagePresenting, setIsPagePresenting] = useState(false)
  const [isWebviewLoading, setIsWebviewLoading] = useState(false)

  const clearPagePresentingTimer = useCallback((): void => {
    if (pagePresentingClearTimerRef.current === null) {
      return
    }

    pagePresentingClearTimerRef.current.cancel()
    pagePresentingClearTimerRef.current = null
  }, [])

  const clearWebviewLoadingTimer = useCallback((): void => {
    if (webviewLoadingClearTimerRef.current === null) {
      return
    }

    webviewLoadingClearTimerRef.current.cancel()
    webviewLoadingClearTimerRef.current = null
  }, [])

  useUnmount(() => {
    clearPagePresentingTimer()
    clearWebviewLoadingTimer()
  })

  const beginPagePresenting = useCallback((): void => {
    clearPagePresentingTimer()
    pagePresentingStartedAtRef.current = Date.now()
    setIsPagePresenting(true)
  }, [clearPagePresentingTimer])

  const endPagePresenting = useCallback((): void => {
    const delay = getRemainingLoadingDelay(pagePresentingStartedAtRef.current)
    clearPagePresentingTimer()

    if (delay <= 0) {
      setIsPagePresenting(false)
      pagePresentingStartedAtRef.current = 0
      return
    }

    pagePresentingClearTimerRef.current = timers.after(
      delay,
      () => {
        pagePresentingClearTimerRef.current = null
        pagePresentingStartedAtRef.current = 0
        setIsPagePresenting(false)
      },
      { label: 'browser.pagePresenting.clear' }
    )
  }, [clearPagePresentingTimer, timers])

  const beginWebviewLoading = useCallback((): void => {
    clearWebviewLoadingTimer()
    webviewLoadingStartedAtRef.current = Date.now()
    setIsWebviewLoading(true)
  }, [clearWebviewLoadingTimer])

  const endWebviewLoading = useCallback((): void => {
    const delay = getRemainingLoadingDelay(webviewLoadingStartedAtRef.current)
    clearWebviewLoadingTimer()

    if (delay <= 0) {
      setIsWebviewLoading(false)
      webviewLoadingStartedAtRef.current = 0
      return
    }

    webviewLoadingClearTimerRef.current = timers.after(
      delay,
      () => {
        webviewLoadingClearTimerRef.current = null
        webviewLoadingStartedAtRef.current = 0
        setIsWebviewLoading(false)
      },
      { label: 'browser.webviewLoading.clear' }
    )
  }, [clearWebviewLoadingTimer, timers])

  const resetPageLoadingState = useCallback((): void => {
    clearPagePresentingTimer()
    clearWebviewLoadingTimer()
    pagePresentingStartedAtRef.current = 0
    webviewLoadingStartedAtRef.current = 0
    setIsPagePresenting(false)
    setIsWebviewLoading(false)
  }, [clearPagePresentingTimer, clearWebviewLoadingTimer])

  return {
    isPagePresenting,
    isWebviewLoading,
    beginPagePresenting,
    endPagePresenting,
    beginWebviewLoading,
    endWebviewLoading,
    resetPageLoadingState,
  }
}
