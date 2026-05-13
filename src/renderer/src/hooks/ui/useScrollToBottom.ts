import { useCallback, useEffect, useLayoutEffect, useRef, type RefObject } from 'react'
import { useEventListener } from '@hooks/generic'

const AutoScrollThresholdPx = 24
const UpwardScrollTolerancePx = 1

export function useScrollToBottom<T extends HTMLElement>(
  trigger: unknown
): RefObject<T | null> {
  const ref = useRef<T>(null)
  const shouldStickToBottomRef = useRef(true)
  const lastScrollTopRef = useRef(0)

  const isNearBottom = useCallback((element: T): boolean => {
    return (
      element.scrollHeight - element.clientHeight - element.scrollTop <= AutoScrollThresholdPx
    )
  }, [])

  const updatePinnedState = useCallback((): void => {
    const element = ref.current

    if (!element) {
      return
    }

    const currentScrollTop = element.scrollTop
    const isScrollingUp = currentScrollTop < lastScrollTopRef.current - UpwardScrollTolerancePx

    if (isScrollingUp) {
      shouldStickToBottomRef.current = false
    } else if (isNearBottom(element)) {
      shouldStickToBottomRef.current = true
    }

    lastScrollTopRef.current = currentScrollTop
  }, [isNearBottom])

  useEventListener('scroll', updatePinnedState, { target: ref, passive: true })

  useEffect(() => {
    const element = ref.current

    if (!element) {
      return
    }

    shouldStickToBottomRef.current = isNearBottom(element)
    lastScrollTopRef.current = element.scrollTop
  }, [])

  useLayoutEffect(() => {
    const element = ref.current

    if (!element || !shouldStickToBottomRef.current) {
      return
    }

    element.scrollTo({
      top: element.scrollHeight,
      behavior: 'auto',
    })
  }, [trigger])

  return ref
}
