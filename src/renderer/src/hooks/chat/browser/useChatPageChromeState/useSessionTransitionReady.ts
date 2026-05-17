import { useEffect, useRef, useState } from 'react'

import type { TimerLease } from '@velaros/core/utils/TimerScope'

import { useTimerScope } from '@hooks/generic'

export function useSessionTransitionReady(): boolean {
  const [ready, setReady] = useState(false)
  const timers = useTimerScope('useSessionTransitionReady')
  const raf1Ref = useRef<TimerLease | null>(null)
  const raf2Ref = useRef<TimerLease | null>(null)

  useEffect(() => {
    raf1Ref.current = timers.nextFrame(() => {
      raf2Ref.current = timers.nextFrame(() => {
        setReady(true)
      })
    })
    return () => {
      raf1Ref.current?.cancel()
      raf2Ref.current?.cancel()
      raf1Ref.current = null
      raf2Ref.current = null
    }
  }, [timers])

  return ready
}
