import { useRef } from 'react'

import { useLatest, useMemoizedFn, useUnmount } from '@hooks/generic'

/**
 * Coalesce rapid invocations into one requestAnimationFrame callback; cancels pending work on unmount.
 */
export function useRafSchedule(callback: () => void): () => void {
  const frameRef = useRef(0)
  const cb = useLatest(callback)

  useUnmount(() => {
    window.cancelAnimationFrame(frameRef.current)
  })

  return useMemoizedFn((): void => {
    window.cancelAnimationFrame(frameRef.current)
    frameRef.current = window.requestAnimationFrame(() => {
      cb.current()
    })
  })
}
