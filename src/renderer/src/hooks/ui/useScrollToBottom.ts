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

export function useScrollToBottom<T extends HTMLElement>(
  trigger: unknown,
  resetKey: unknown = trigger
): RefObject<Nullable<T>> {
  const ref = useRef<T>(null)
  const shouldStickToBottomRef = useRef(true)
  const lastScrollTopRef = useRef(0)
  const lastResetKeyRef = useRef(resetKey)
  const scrollTimers = useTimerScope('useScrollToBottom')
  const scrollFrameRef = useRef<Nullable<TimerLease>>(null)

  const isNearBottom = useCallback((element: T): boolean => (
      element.scrollHeight - element.clientHeight - element.scrollTop <= AutoScrollThresholdPx
    ), [])

  const scrollToBottom = useCallback((element: T): void => {
    element.scrollTo({
      top: element.scrollHeight,
      behavior: 'auto',
    })
    lastScrollTopRef.current = element.scrollTop
  }, [])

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
  }, [isNearBottom])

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
    lastResetKeyRef.current = resetKey
    shouldStickToBottomRef.current = resolveAutoScrollPinnedAfterReset({
      currentPinned: shouldStickToBottomRef.current,
      resetKeyChanged,
    })

    if (!element || !shouldStickToBottomRef.current) return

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
  }, [cancelPendingScroll, resetKey, scrollTimers, scrollToBottom, trigger])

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
