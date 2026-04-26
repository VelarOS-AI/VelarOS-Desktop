import { useEffect, useLayoutEffect, useRef } from 'react'

const AutoScrollThresholdPx = 24
const UpwardScrollTolerancePx = 1

export function useScrollToBottom<T extends HTMLElement>(
  trigger: unknown
): React.RefObject<T | null> {
  const ref = useRef<T>(null)
  const shouldStickToBottomRef = useRef(true)
  const lastScrollTopRef = useRef(0)

  useEffect(() => {
    const element = ref.current

    if (!element) {
      return
    }

    const isNearBottom = (): boolean =>
      element.scrollHeight - element.clientHeight - element.scrollTop <= AutoScrollThresholdPx

    const updatePinnedState = (): void => {
      const currentScrollTop = element.scrollTop
      const isScrollingUp = currentScrollTop < lastScrollTopRef.current - UpwardScrollTolerancePx

      if (isScrollingUp) {
        shouldStickToBottomRef.current = false
      } else if (isNearBottom()) {
        shouldStickToBottomRef.current = true
      }

      lastScrollTopRef.current = currentScrollTop
    }

    shouldStickToBottomRef.current = isNearBottom()
    lastScrollTopRef.current = element.scrollTop
    element.addEventListener('scroll', updatePinnedState, { passive: true })

    return () => {
      element.removeEventListener('scroll', updatePinnedState)
    }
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
