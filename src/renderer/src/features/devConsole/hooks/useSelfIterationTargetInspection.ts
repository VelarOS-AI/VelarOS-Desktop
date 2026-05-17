import { useCallback, useMemo, useRef, useState } from 'react'

import { Result } from '@shared/result'
import type {
  SelfIterationTargetInspectRequest,
  SelfIterationTargetRuntimeSnapshot,
} from '@shared/types'
import { useMonotonicAsyncRequest } from '@hooks/generic'
import { sleepMs } from '@utils/async/sleepMs'
import { rendererIpc } from '@/ipc'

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
    !!snapshot.selectedPageId &&
    (snapshot.readyState === 'interactive' || snapshot.readyState === 'complete')
  )
}

export function useSelfIterationTargetInspection(
  workspaceRoot: string | null,
  chatSessionId: string | null
): SelfIterationTargetInspectionState {
  const [snapshot, setSnapshot] = useState<SelfIterationTargetRuntimeSnapshot | null>(null)
  const [isInspecting, setIsInspecting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const inspectFlightCountRef = useRef(0)
  const { abandonInFlightRequests, completeIfActive, isActive, start } = useMonotonicAsyncRequest()

  const inspect = useCallback(
    async (
      options: Omit<SelfIterationTargetInspectRequest, 'workspaceRoot'> = {}
    ): Promise<SelfIterationTargetRuntimeSnapshot | null> => {
      if (!workspaceRoot || !chatSessionId) {
        abandonInFlightRequests()
        inspectFlightCountRef.current = 0
        setSnapshot(null)
        setIsInspecting(false)
        return null
      }

      const generation = start()
      inspectFlightCountRef.current += 1
      setIsInspecting(true)
      setError(null)

      try {
        const nextSnapshot = Result.unwrap(
          await rendererIpc.selfIteration.inspectSelfIterationTarget({
            workspaceRoot,
            includeConsole: true,
            includeDom: true,
            includeScreenshot: true,
            ...options,
            chatSessionId,
          })
        )

        if (!isActive(generation)) {
          return null
        }

        setSnapshot(nextSnapshot)
        if (nextSnapshot.error) {
          setError(nextSnapshot.error)
        }
        return nextSnapshot
      } catch (nextError) {
        if (!isActive(generation)) {
          return null
        }

        setError(nextError instanceof Error ? nextError.message : 'Failed to inspect target')
        return null
      } finally {
        inspectFlightCountRef.current = Math.max(0, inspectFlightCountRef.current - 1)
        if (inspectFlightCountRef.current === 0) {
          setIsInspecting(false)
        }
        completeIfActive(generation)
      }
    },
    [abandonInFlightRequests, chatSessionId, completeIfActive, isActive, start, workspaceRoot]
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
        await sleepMs(intervalMs)
      }

      return latestSnapshot
    },
    [inspect]
  )

  const clear = useCallback(() => {
    abandonInFlightRequests()
    inspectFlightCountRef.current = 0
    setSnapshot(null)
    setError(null)
    setIsInspecting(false)
  }, [abandonInFlightRequests])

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
