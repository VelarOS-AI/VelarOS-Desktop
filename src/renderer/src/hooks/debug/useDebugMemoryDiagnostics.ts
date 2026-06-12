import { useEffect, useState } from 'react'

import type { MemoryDiagnostics } from '@velaros/core/types'

import { rendererIpc } from '@/ipc'

const MEMORY_POLL_MS = 8_000

export function useDebugMemoryDiagnostics(enabled: boolean): Nullable<MemoryDiagnostics> {
  const [memoryDiagnostics, setMemoryDiagnostics] = useState<Nullable<MemoryDiagnostics>>(null)

  useEffect(() => {
    if (!enabled) {
      setMemoryDiagnostics((current) => (current === null ? current : null))
      return undefined
    }

    let active = true

    const refreshMemoryDiagnostics = (): void => {
      void rendererIpc.settings.getMemoryDiagnostics().then((result) => {
        if (!active) return
        setMemoryDiagnostics(result.ok ? result.data : null)
      })
    }

    refreshMemoryDiagnostics()
    const timer = window.setInterval(refreshMemoryDiagnostics, MEMORY_POLL_MS)

    return () => {
      active = false
      window.clearInterval(timer)
    }
  }, [enabled])

  return memoryDiagnostics
}
