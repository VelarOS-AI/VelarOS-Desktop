import { useRef } from 'react'

import type { TimerLease } from '@velaros/core/utils/TimerScope'

import { useLatest, useMemoizedFn, useTimerScope, useUnmount } from '@hooks/generic'

/**
 * Coalesce rapid invocations into one requestAnimationFrame callback; cancels pending work on unmount.
 */
export function useRafSchedule(callback: () => void): () => void {
  const frameRef = useRef<LooseOptional<TimerLease>>(null)
  const timers = useTimerScope('useRafSchedule')
  const cb = useLatest(callback)

  useUnmount(() => {
    frameRef.current?.cancel()
  })

  return useMemoizedFn((): void => {
    frameRef.current?.cancel()
    frameRef.current = timers.nextFrame(() => {
      cb.current()
    })
  })
}
