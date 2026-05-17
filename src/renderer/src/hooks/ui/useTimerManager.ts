import { useRef } from 'react'

import { TimerManager } from '@velaros/core/utils/TimerManager'

import { useUnmount } from '@hooks/ahooks'

function useTimerManager(name?: string): TimerManager {
  const managerRef = useRef<LooseOptional<TimerManager>>(null)
  if (!managerRef.current) {
    managerRef.current = new TimerManager({ name })
  }

  useUnmount(() => {
    managerRef.current?.dispose()
  })

  return managerRef.current
}

export { useTimerManager }
