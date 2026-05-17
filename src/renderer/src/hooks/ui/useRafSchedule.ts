import { useRef } from 'react'

import type { TimerLease } from '@velaros/core/utils/TimerScope'

import { useLatest, useMemoizedFn, useTimerScope, useUnmount } from '@hooks/generic'

/** 把快速连续调用合并到下一帧执行，并在卸载时取消待执行任务。 */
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
