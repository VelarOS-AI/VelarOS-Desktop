import { useEffect, useRef } from 'react'

import type { TimerScope } from '@velaros-ai/velaros/core/utils/TimerScope'

import {
  createTimerScopeLifecycleState,
  markTimerScopeCommitted,
  prepareTimerScopeRender,
  type TimerScopeLifecycleState,
} from '@/hooks/ui/timerScopeLifecycle'

function useTimerScope(name?: string): TimerScope {
  const lifecycleRef = useRef<LooseOptional<TimerScopeLifecycleState>>(null)
  if (!lifecycleRef.current) {
    lifecycleRef.current = createTimerScopeLifecycleState()
  }

  const lifecycle = lifecycleRef.current
  const timers = prepareTimerScopeRender(lifecycle, name)

  useEffect(() => markTimerScopeCommitted(lifecycle, timers), [lifecycle, timers])

  return timers
}

export { useTimerScope }
