import { type RefObject, useCallback, useEffect, useLayoutEffect, useRef } from 'react'

import type { TimerLease } from '@velaros/core/utils/TimerScope'

import { useEventListener, useTimerScope } from '@hooks/generic'
import {
  resolveAutoScrollPinnedAfterReset,
  resolveAutoScrollPinnedAfterScroll,
  shouldAutoScrollAfterContentResize,
} from '@utils/dom/scrollBehavior.utils'

const AutoScrollThresholdPx = 24
const UpwardScrollTolerancePx = 1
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
  const { readScrollTop, restoreKey, writeScrollTop } = options

  const isNearBottom = useCallback((element: T): boolean => (
      element.scrollHeight - element.clientHeight - element.scrollTop <= AutoScrollThresholdPx
    ), [])

  const persistScrollTop = useCallback(
    (scrollTop: number): void => {
      writeScrollTop?.(Math.max(0, Math.floor(scrollTop)))
    },
    [writeScrollTop]
  )

  const restoreScrollTop = useCallback(
    (element: T): boolean => {
      const scrollTop = readScrollTop?.()
      if (!isPresent(scrollTop)) return false

      const maxScrollTop = Math.max(element.scrollHeight - element.clientHeight, 0)
      const nextScrollTop = Math.min(Math.max(0, Math.floor(scrollTop)), maxScrollTop)

      element.scrollTo({
        top: nextScrollTop,
        behavior: 'auto',
      })
      lastScrollTopRef.current = element.scrollTop
      shouldStickToBottomRef.current = isNearBottom(element)
      persistScrollTop(element.scrollTop)
      return true
    },
    [isNearBottom, persistScrollTop, readScrollTop]
  )

  const scrollToBottom = useCallback((element: T): void => {
    element.scrollTo({
      top: element.scrollHeight,
      behavior: 'auto',
    })
    lastScrollTopRef.current = element.scrollTop
    persistScrollTop(element.scrollTop)
  }, [persistScrollTop])

  const scrollToBottomIfPinned = useCallback((): void => {
    const element = ref.current
    if (
      !element ||
      !shouldAutoScrollAfterContentResize({ pinned: shouldStickToBottomRef.current })
    ) return

    scrollToBottom(element)
  }, [scrollToBottom])

  const cancelPendingScroll = useCallback((): void => {
    if (!isPresent(scrollFrameRef.current)) return

    scrollFrameRef.current.cancel()
    scrollFrameRef.current = null
  }, [])

  const updatePinnedState = useCallback((): void => {
    const element = ref.current

    if (!element) return

    const currentScrollTop = element.scrollTop
    shouldStickToBottomRef.current = resolveAutoScrollPinnedAfterScroll({
      previousPinned: shouldStickToBottomRef.current,
      previousScrollTop: lastScrollTopRef.current,
      currentScrollTop,
      isNearBottom: isNearBottom(element),
      upwardScrollTolerancePx: UpwardScrollTolerancePx,
    })

    lastScrollTopRef.current = currentScrollTop
    persistScrollTop(currentScrollTop)
  }, [isNearBottom, persistScrollTop])

  useEventListener('scroll', updatePinnedState, { target: ref, passive: true })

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

    if (!shouldStickToBottomRef.current) return

    cancelPendingScroll()
    scrollToBottom(element)
    scrollFrameRef.current = scrollTimers.nextFrame(() => {
      scrollFrameRef.current = null
      const latestElement = ref.current
      if (latestElement && shouldStickToBottomRef.current) {
        scrollToBottom(latestElement)
      }
    })

    return cancelPendingScroll
  }, [
    cancelPendingScroll,
    resetKey,
    restoreKey,
    restoreScrollTop,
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
