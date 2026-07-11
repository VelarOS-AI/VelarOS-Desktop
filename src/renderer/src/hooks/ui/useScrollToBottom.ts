import { type RefObject, useCallback, useEffect, useLayoutEffect, useRef } from 'react'

import type { TimerLease } from '@velaros/core/utils/TimerScope'

import { useEventListener, useTimerScope } from '@hooks/generic'
import {
  AutoScrollSuspendEventName,
  resolveAutoScrollPinnedAfterReset,
  resolveAutoScrollPinnedAfterScroll,
  resolveRestoredScrollTop,
  shouldAutoScrollAfterContentResize,
  shouldCommitScheduledAutoScroll,
  shouldStartImmediateAutoScroll,
  shouldSuspendAutoScrollForWheel,
} from '@utils/dom/scrollBehavior.utils'

const AutoScrollThresholdPx = 24
// 「真正贴底」的判定阈值（远严于 near-bottom 的 24px）：用于「已解除跟随」后判断用户是否回到底部，
// 从而恢复跟随。小到只覆盖亚像素/滚动惯性误差，保证小幅上滑不会被当成「仍在底部」而被拽回。
const AtBottomThresholdPx = 2
const UpwardScrollTolerancePx = 1
// 内容增长（流式吐字 / 工具卡片插入）触发的 resize / 调度帧里，浏览器滚动锚定会让 scrollTop
// 轻微向下抖动。用比"用户主动上滑"更宽的容差判定，避免把这种抖动误当成用户上滑而中断跟随
// （真正的用户上滑幅度远大于此，仍会被滚动事件以 1px 容差精确解除钉底）。
const ContentGrowthUpwardTolerancePx = 48
const UnsetRestoreKey = Symbol('unset-scroll-restore-key')

export interface UseScrollToBottomOptions {
  restoreKey?: unknown
  readScrollTop?: () => Nullable<number>
  writeScrollTop?: (scrollTop: number) => void
}

export function useScrollToBottom<T extends HTMLElement>(
  trigger: unknown,
  resetKey: unknown = trigger,
  options: UseScrollToBottomOptions = {}
): RefObject<Nullable<T>> {
  const ref = useRef<T>(null)
  const shouldStickToBottomRef = useRef(true)
  const lastScrollTopRef = useRef(0)
  const lastResetKeyRef = useRef(resetKey)
  const lastRestoreKeyRef = useRef<unknown>(UnsetRestoreKey)
  const scrollTimers = useTimerScope('useScrollToBottom')
  const scrollFrameRef = useRef<Nullable<TimerLease>>(null)
  const pendingRestoreScrollTopRef = useRef<Nullable<number>>(null)
  const { readScrollTop, restoreKey, writeScrollTop } = options

  const isNearBottom = useCallback(
    (element: T): boolean =>
      element.scrollHeight - element.clientHeight - element.scrollTop <= AutoScrollThresholdPx,
    []
  )

  const isAtBottom = useCallback(
    (element: T): boolean =>
      element.scrollHeight - element.clientHeight - element.scrollTop <= AtBottomThresholdPx,
    []
  )

  const persistScrollTop = useCallback(
    (scrollTop: number): void => {
      writeScrollTop?.(Math.max(0, Math.floor(scrollTop)))
    },
    [writeScrollTop]
  )

  const applyRestoredScrollTop = useCallback(
    (element: T, scrollTop: number): boolean => {
      const maxScrollTop = Math.max(element.scrollHeight - element.clientHeight, 0)
      const restoredScrollTop = resolveRestoredScrollTop({
        scrollTop,
        maxScrollTop,
      })

      element.scrollTo({
        top: restoredScrollTop.nextScrollTop,
        behavior: 'auto',
      })
      lastScrollTopRef.current = element.scrollTop
      pendingRestoreScrollTopRef.current = restoredScrollTop.pendingScrollTop

      if (!restoredScrollTop.shouldPersist) {
        shouldStickToBottomRef.current = false
        return true
      }

      shouldStickToBottomRef.current = isNearBottom(element)
      persistScrollTop(element.scrollTop)
      return true
    },
    [isNearBottom, persistScrollTop]
  )

  const restoreScrollTop = useCallback(
    (element: T): boolean => {
      const scrollTop = readScrollTop?.()
      if (!isPresent(scrollTop)) return false

      return applyRestoredScrollTop(element, scrollTop)
    },
    [applyRestoredScrollTop, readScrollTop]
  )

  const restorePendingScrollTop = useCallback(
    (element: T): boolean => {
      const scrollTop = pendingRestoreScrollTopRef.current
      if (!isPresent(scrollTop)) return false

      return applyRestoredScrollTop(element, scrollTop)
    },
    [applyRestoredScrollTop]
  )

  const scrollToBottom = useCallback(
    (element: T): void => {
      element.scrollTo({
        top: element.scrollHeight,
        behavior: 'auto',
      })
      lastScrollTopRef.current = element.scrollTop
      persistScrollTop(element.scrollTop)
    },
    [persistScrollTop]
  )

  const scrollToBottomIfPinned = useCallback((): void => {
    const element = ref.current
    if (!element) return

    if (restorePendingScrollTop(element)) return

    const currentScrollTop = element.scrollTop
    const shouldAutoScroll = shouldAutoScrollAfterContentResize({
      pinned: shouldStickToBottomRef.current,
      previousScrollTop: lastScrollTopRef.current,
      currentScrollTop,
      isNearBottom: isNearBottom(element),
      movementTolerancePx: ContentGrowthUpwardTolerancePx,
    })

    if (!shouldAutoScroll) {
      shouldStickToBottomRef.current = false
      lastScrollTopRef.current = currentScrollTop
      persistScrollTop(currentScrollTop)
      return
    }

    scrollToBottom(element)
  }, [isNearBottom, persistScrollTop, restorePendingScrollTop, scrollToBottom])

  const cancelPendingScroll = useCallback((): void => {
    if (!isPresent(scrollFrameRef.current)) return

    scrollFrameRef.current.cancel()
    scrollFrameRef.current = null
  }, [])

  const suspendAutoScroll = useCallback((): void => {
    const element = ref.current
    if (!element) return

    cancelPendingScroll()
    shouldStickToBottomRef.current = false
    lastScrollTopRef.current = element.scrollTop
    persistScrollTop(element.scrollTop)
  }, [cancelPendingScroll, persistScrollTop])

  const suspendAutoScrollOnUpwardWheel = useCallback(
    (event: WheelEvent): void => {
      if (!shouldSuspendAutoScrollForWheel(event.deltaY)) return

      // wheel 会先于 scroll 到达。流式内容可能在两者之间触发布局贴底，所以要在用户
      // 表达上滑意图时立即停掉跟随，不能等 scrollTop 已经变化后再判断。
      suspendAutoScroll()
    },
    [suspendAutoScroll]
  )

  const updatePinnedState = useCallback((): void => {
    const element = ref.current

    if (!element) return

    if (isPresent(pendingRestoreScrollTopRef.current)) {
      shouldStickToBottomRef.current = false
      lastScrollTopRef.current = element.scrollTop
      return
    }

    const currentScrollTop = element.scrollTop
    shouldStickToBottomRef.current = resolveAutoScrollPinnedAfterScroll({
      previousPinned: shouldStickToBottomRef.current,
      previousScrollTop: lastScrollTopRef.current,
      currentScrollTop,
      isNearBottom: isNearBottom(element),
      isAtBottom: isAtBottom(element),
      upwardScrollTolerancePx: UpwardScrollTolerancePx,
    })

    lastScrollTopRef.current = currentScrollTop
    persistScrollTop(currentScrollTop)
  }, [isAtBottom, isNearBottom, persistScrollTop])

  useEventListener('scroll', updatePinnedState, { target: ref, passive: true })
  useEventListener('wheel', suspendAutoScrollOnUpwardWheel, { target: ref, passive: true })
  useEventListener(AutoScrollSuspendEventName, suspendAutoScroll, { target: ref })

  useEffect(() => {
    const element = ref.current

    if (!element) return

    shouldStickToBottomRef.current = true
    lastScrollTopRef.current = element.scrollTop
  }, [])

  useLayoutEffect(() => {
    const element = ref.current
    const resetKeyChanged = !Object.is(lastResetKeyRef.current, resetKey)
    const restoreKeyChanged = !Object.is(lastRestoreKeyRef.current, restoreKey)
    lastResetKeyRef.current = resetKey
    lastRestoreKeyRef.current = restoreKey
    shouldStickToBottomRef.current = resolveAutoScrollPinnedAfterReset({
      currentPinned: shouldStickToBottomRef.current,
      resetKeyChanged,
    })

    if (!element) return

    if (restoreKeyChanged && restoreScrollTop(element)) return

    if (restorePendingScrollTop(element)) return

    if (!shouldStickToBottomRef.current) return

    const currentScrollTop = element.scrollTop
    const shouldAutoScroll = shouldStartImmediateAutoScroll({
      pinned: shouldStickToBottomRef.current,
      previousScrollTop: lastScrollTopRef.current,
      currentScrollTop,
      isNearBottom: isNearBottom(element),
      movementTolerancePx: ContentGrowthUpwardTolerancePx,
    })

    if (!shouldAutoScroll) {
      shouldStickToBottomRef.current = false
      lastScrollTopRef.current = currentScrollTop
      persistScrollTop(currentScrollTop)
      return
    }

    cancelPendingScroll()
    scrollToBottom(element)
    const scheduledScrollTop = element.scrollTop
    scrollFrameRef.current = scrollTimers.nextFrame(() => {
      scrollFrameRef.current = null
      const latestElement = ref.current
      if (!latestElement) return

      if (
        shouldCommitScheduledAutoScroll({
          pinned: shouldStickToBottomRef.current,
          scheduledScrollTop,
          currentScrollTop: latestElement.scrollTop,
          isNearBottom: isNearBottom(latestElement),
          movementTolerancePx: ContentGrowthUpwardTolerancePx,
        })
      ) {
        scrollToBottom(latestElement)
        return
      }

      shouldStickToBottomRef.current = false
      lastScrollTopRef.current = latestElement.scrollTop
      persistScrollTop(latestElement.scrollTop)
    })

    return cancelPendingScroll
  }, [
    cancelPendingScroll,
    resetKey,
    restoreKey,
    restoreScrollTop,
    restorePendingScrollTop,
    isNearBottom,
    persistScrollTop,
    scrollTimers,
    scrollToBottom,
    trigger,
  ])

  useEffect(() => {
    const element = ref.current
    const ResizeObserverConstructor = globalThis.ResizeObserver
    if (!element || !ResizeObserverConstructor) return

    const observer = new ResizeObserverConstructor(scrollToBottomIfPinned)
    observer.observe(element)

    const contentElement = element.firstElementChild
    if (contentElement) {
      observer.observe(contentElement)
    }

    return () => {
      observer.disconnect()
    }
  }, [resetKey, scrollToBottomIfPinned, trigger])

  return ref
}
