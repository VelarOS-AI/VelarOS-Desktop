// 域：浏览器舞台两个 loading 遮罩（页面呈现中 / webview 加载中）的**显隐节奏**。
//
// **为什么不是直接 setState(true/false)**：两端各有一个人眼问题，所以每个标志都是同一个两段延时状态机——
//  - **进场延时**（`BrowserLoadingRevealDelayMs`）：140ms 内就结束的加载**根本不显示**遮罩，
//    否则每次导航都闪一下白；
//  - **最短驻留**（`BrowserLoadingMinimumMs`）：一旦显示出来就至少留 280ms 再撤，
//    否则遮罩会在肉眼可辨之前就消失，看起来像界面抖了一下。
//
// 两个标志的状态机**完全同构**，因此只写一份（`useDelayedLoadingFlag`）、实例化两次；
// 想给其中一个单独调参之前先问：两个遮罩同时出现时节奏不一致会不会更难看（当初就是因此统一的）。
//
// **两个实例共用调用方传进来的同一个 TimerScope**：卸载时一次性回收，label 用前缀区分（诊断可读）。
import { useCallback, useRef, useState } from 'react'
import { useUnmount } from 'ahooks'

import { isPresent } from '@velaros-ai/velaros/core'
import type { TimerLease } from '@velaros-ai/velaros/core/utils/TimerScope'

import { useTimerScope } from '@/hooks/ui/useTimerScope'

const BrowserLoadingMinimumMs = 280
const BrowserLoadingRevealDelayMs = 140

type BrowserLoadingTimerScope = ReturnType<typeof useTimerScope>

interface DelayedLoadingFlag {
  isVisible: boolean
  begin: () => void
  end: () => void
  reset: () => void
}

function getRemainingLoadingDelay(startedAt: number): number {
  if (startedAt <= 0) return 0

  return Math.max(0, BrowserLoadingMinimumMs - (Date.now() - startedAt))
}

/** 单个遮罩标志的两段延时状态机：进场延时 + 最短驻留。`timers` 由调用方注入以共用同一个回收域。 */
function useDelayedLoadingFlag(
  timers: BrowserLoadingTimerScope,
  timerLabelPrefix: string
): DelayedLoadingFlag {
  const [isVisible, setIsVisible] = useState(false)
  const shownAtRef = useRef(0)
  const revealTimerRef = useRef<TimerLease>(null)
  const clearTimerRef = useRef<TimerLease>(null)

  const cancelRevealTimer = useCallback((): void => {
    if (!isPresent(revealTimerRef.current)) return

    revealTimerRef.current.cancel()
    revealTimerRef.current = null
  }, [])

  const cancelClearTimer = useCallback((): void => {
    if (!isPresent(clearTimerRef.current)) return

    clearTimerRef.current.cancel()
    clearTimerRef.current = null
  }, [])

  const begin = useCallback((): void => {
    cancelClearTimer()
    cancelRevealTimer()
    // 已经显示出来了就不重排进场：重复 begin（连续导航）不应该让遮罩重新开始计时。
    if (shownAtRef.current > 0) return

    revealTimerRef.current = timers.after(
      BrowserLoadingRevealDelayMs,
      () => {
        revealTimerRef.current = null
        shownAtRef.current = Date.now()
        setIsVisible(true)
      },
      { label: `${timerLabelPrefix}.reveal` }
    )
  }, [cancelClearTimer, cancelRevealTimer, timerLabelPrefix, timers])

  const end = useCallback((): void => {
    cancelRevealTimer()
    const delay = getRemainingLoadingDelay(shownAtRef.current)
    cancelClearTimer()

    // 还没到进场时间就结束了：遮罩从未出现，直接归零（这是"快加载不闪"的那一半）。
    if (delay <= 0) {
      setIsVisible(false)
      shownAtRef.current = 0
      return
    }

    clearTimerRef.current = timers.after(
      delay,
      () => {
        clearTimerRef.current = null
        shownAtRef.current = 0
        setIsVisible(false)
      },
      { label: `${timerLabelPrefix}.clear` }
    )
  }, [cancelClearTimer, cancelRevealTimer, timerLabelPrefix, timers])

  const reset = useCallback((): void => {
    cancelRevealTimer()
    cancelClearTimer()
    shownAtRef.current = 0
    setIsVisible(false)
  }, [cancelClearTimer, cancelRevealTimer])

  useUnmount(() => {
    cancelRevealTimer()
    cancelClearTimer()
  })

  return { isVisible, begin, end, reset }
}

interface BrowserPageStageLoadingMask {
  isPagePresenting: boolean
  isWebviewLoading: boolean
  beginPagePresenting: () => void
  endPagePresenting: () => void
  beginWebviewLoading: () => void
  endWebviewLoading: () => void
  resetPageLoadingState: () => void
}

export function useBrowserPageStageLoadingDelays(): BrowserPageStageLoadingMask {
  const timers = useTimerScope('useBrowserPageStageLoadingDelays')
  const pagePresenting = useDelayedLoadingFlag(timers, 'browser.pagePresenting')
  const webviewLoading = useDelayedLoadingFlag(timers, 'browser.webviewLoading')

  // 依赖表列的是两个 reset 函数本身（它们是稳定的），不是切片对象——对象每次渲染都是新引用，
  // 挂对象会让 resetPageLoadingState 引用不稳，进而让消费方挂着它的 effect 每帧重跑。
  const { reset: resetPagePresenting } = pagePresenting
  const { reset: resetWebviewLoading } = webviewLoading
  const resetPageLoadingState = useCallback((): void => {
    resetPagePresenting()
    resetWebviewLoading()
  }, [resetPagePresenting, resetWebviewLoading])

  return {
    isPagePresenting: pagePresenting.isVisible,
    isWebviewLoading: webviewLoading.isVisible,
    beginPagePresenting: pagePresenting.begin,
    endPagePresenting: pagePresenting.end,
    beginWebviewLoading: webviewLoading.begin,
    endWebviewLoading: webviewLoading.end,
    resetPageLoadingState,
  }
}
