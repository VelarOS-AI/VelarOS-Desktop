import { useRef } from 'react'

import { TimerScope } from '@velaros/core/utils/TimerScope'

import { useUnmount } from '@hooks/ahooks'

function useTimerScope(name?: string): TimerScope {
  const scopeRef = useRef<LooseOptional<TimerScope>>(null)
  if (!scopeRef.current || scopeRef.current.isDisposed) {
    scopeRef.current = new TimerScope({ name })
  }

  useUnmount(() => {
    scopeRef.current?.dispose()
    scopeRef.current = null
  })

  return scopeRef.current
}

export { useTimerScope }
