import { useCallback, useRef, useState } from 'react'

import type { TimerLease } from '@velaros/core/utils/TimerScope'

import { useTimerScope, useUnmount } from '@hooks/generic'

export const BrowserLoadingMinimumMs = 280
export const BrowserLoadingRevealDelayMs = 140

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
  const pagePresentingRevealTimerRef = useRef<TimerLease>(null)
  const pagePresentingClearTimerRef = useRef<TimerLease>(null)
  const webviewLoadingStartedAtRef = useRef(0)
  const webviewLoadingRevealTimerRef = useRef<TimerLease>(null)
  const webviewLoadingClearTimerRef = useRef<TimerLease>(null)

  const [isPagePresenting, setIsPagePresenting] = useState(false)
  const [isWebviewLoading, setIsWebviewLoading] = useState(false)

  const clearPagePresentingTimer = useCallback((): void => {
    if (!isPresent(pagePresentingClearTimerRef.current)) {
      return
    }

    pagePresentingClearTimerRef.current.cancel()
    pagePresentingClearTimerRef.current = null
  }, [])

  const clearPagePresentingRevealTimer = useCallback((): void => {
    if (!isPresent(pagePresentingRevealTimerRef.current)) {
      return
    }

    pagePresentingRevealTimerRef.current.cancel()
    pagePresentingRevealTimerRef.current = null
  }, [])

  const clearWebviewLoadingTimer = useCallback((): void => {
    if (!isPresent(webviewLoadingClearTimerRef.current)) {
      return
    }

    webviewLoadingClearTimerRef.current.cancel()
    webviewLoadingClearTimerRef.current = null
  }, [])

  const clearWebviewLoadingRevealTimer = useCallback((): void => {
    if (!isPresent(webviewLoadingRevealTimerRef.current)) {
      return
    }

    webviewLoadingRevealTimerRef.current.cancel()
    webviewLoadingRevealTimerRef.current = null
  }, [])

  useUnmount(() => {
    clearPagePresentingRevealTimer()
    clearPagePresentingTimer()
    clearWebviewLoadingRevealTimer()
    clearWebviewLoadingTimer()
  })

  const beginPagePresenting = useCallback((): void => {
    clearPagePresentingTimer()
    clearPagePresentingRevealTimer()
    if (pagePresentingStartedAtRef.current > 0) {
      return
    }

    pagePresentingRevealTimerRef.current = timers.after(
      BrowserLoadingRevealDelayMs,
      () => {
        pagePresentingRevealTimerRef.current = null
        pagePresentingStartedAtRef.current = Date.now()
        setIsPagePresenting(true)
      },
      { label: 'browser.pagePresenting.reveal' }
    )
  }, [clearPagePresentingRevealTimer, clearPagePresentingTimer, timers])

  const endPagePresenting = useCallback((): void => {
    clearPagePresentingRevealTimer()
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
  }, [clearPagePresentingRevealTimer, clearPagePresentingTimer, timers])

  const beginWebviewLoading = useCallback((): void => {
    clearWebviewLoadingTimer()
    clearWebviewLoadingRevealTimer()
    if (webviewLoadingStartedAtRef.current > 0) {
      return
    }

    webviewLoadingRevealTimerRef.current = timers.after(
      BrowserLoadingRevealDelayMs,
      () => {
        webviewLoadingRevealTimerRef.current = null
        webviewLoadingStartedAtRef.current = Date.now()
        setIsWebviewLoading(true)
      },
      { label: 'browser.webviewLoading.reveal' }
    )
  }, [clearWebviewLoadingRevealTimer, clearWebviewLoadingTimer, timers])

  const endWebviewLoading = useCallback((): void => {
    clearWebviewLoadingRevealTimer()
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
  }, [clearWebviewLoadingRevealTimer, clearWebviewLoadingTimer, timers])

  const resetPageLoadingState = useCallback((): void => {
    clearPagePresentingRevealTimer()
    clearPagePresentingTimer()
    clearWebviewLoadingRevealTimer()
    clearWebviewLoadingTimer()
    pagePresentingStartedAtRef.current = 0
    webviewLoadingStartedAtRef.current = 0
    setIsPagePresenting(false)
    setIsWebviewLoading(false)
  }, [
    clearPagePresentingRevealTimer,
    clearPagePresentingTimer,
    clearWebviewLoadingRevealTimer,
    clearWebviewLoadingTimer,
  ])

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
