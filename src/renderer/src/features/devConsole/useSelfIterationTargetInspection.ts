import { useCallback, useMemo, useState } from 'react'
import { Result } from '@shared/result'
import type {
  SelfIterationTargetInspectRequest,
  SelfIterationTargetRuntimeSnapshot,
} from '@shared/types'

interface SelfIterationTargetInspectionState {
  snapshot: SelfIterationTargetRuntimeSnapshot | null
  isInspecting: boolean
  error: string | null
  inspect: (
    options?: Omit<SelfIterationTargetInspectRequest, 'workspaceRoot'>
  ) => Promise<SelfIterationTargetRuntimeSnapshot | null>
  waitForReady: (
    options?: Omit<SelfIterationTargetInspectRequest, 'workspaceRoot'> & {
      timeoutMs?: number
      intervalMs?: number
    }
  ) => Promise<SelfIterationTargetRuntimeSnapshot | null>
  clear: () => void
}

function isReadySnapshot(snapshot: SelfIterationTargetRuntimeSnapshot): boolean {
  return (
    !snapshot.error &&
    Boolean(snapshot.selectedPageId) &&
    (snapshot.readyState === 'interactive' || snapshot.readyState === 'complete')
  )
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    window.setTimeout(resolve, ms)
  })
}

export function useSelfIterationTargetInspection(
  workspaceRoot: string | null
): SelfIterationTargetInspectionState {
  const [snapshot, setSnapshot] = useState<SelfIterationTargetRuntimeSnapshot | null>(null)
  const [isInspecting, setIsInspecting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const inspect = useCallback(
    async (
      options: Omit<SelfIterationTargetInspectRequest, 'workspaceRoot'> = {}
    ): Promise<SelfIterationTargetRuntimeSnapshot | null> => {
      if (!workspaceRoot) {
        setSnapshot(null)
        return null
      }

      try {
        setIsInspecting(true)
        setError(null)
        const nextSnapshot = Result.unwrap(
          await window.api.inspectSelfIterationTarget({
            workspaceRoot,
            includeConsole: true,
            includeDom: true,
            includeScreenshot: true,
            ...options,
          })
        )
        setSnapshot(nextSnapshot)
        if (nextSnapshot.error) {
          setError(nextSnapshot.error)
        }
        return nextSnapshot
      } catch (nextError) {
        setError(nextError instanceof Error ? nextError.message : 'Failed to inspect target')
        return null
      } finally {
        setIsInspecting(false)
      }
    },
    [workspaceRoot]
  )

  const waitForReady = useCallback<SelfIterationTargetInspectionState['waitForReady']>(
    async ({ timeoutMs = 18_000, intervalMs = 800, ...options } = {}) => {
      const deadline = Date.now() + timeoutMs
      let latestSnapshot: SelfIterationTargetRuntimeSnapshot | null = null

      while (Date.now() <= deadline) {
        latestSnapshot = await inspect(options)
        if (latestSnapshot && isReadySnapshot(latestSnapshot)) {
          return latestSnapshot
        }
        await delay(intervalMs)
      }

      return latestSnapshot
    },
    [inspect]
  )

  const clear = useCallback(() => {
    setSnapshot(null)
    setError(null)
  }, [])

  return useMemo(
    () => ({
      snapshot,
      isInspecting,
      error,
      inspect,
      waitForReady,
      clear,
    }),
    [clear, error, inspect, isInspecting, snapshot, waitForReady]
  )
}
