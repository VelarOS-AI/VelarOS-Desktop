import { useCallback, useEffect, useState } from 'react'

import { Result } from '@shared/result'
import type { SelfIterationSupervisorEventStream } from '@shared/types'
import { useInterval, useLatest, useMonotonicAsyncRequest } from '@hooks/generic'
import { rendererIpc } from '@/ipc'

export interface SelfIterationSupervisorEventStreamInput {
  workspaceRoot: Nullable<string>
  taskId: Nullable<string>
  runId?: LooseOptional<string>
  sessionId?: LooseOptional<string>
  enabled?: boolean
}

export interface SelfIterationSupervisorEventStreamState {
  stream: Nullable<SelfIterationSupervisorEventStream>
  isLoading: boolean
  error: Nullable<string>
  refresh: () => Promise<void>
}

export function useSelfIterationSupervisorEventStream({
  workspaceRoot,
  taskId,
  runId,
  sessionId,
  enabled = true,
}: SelfIterationSupervisorEventStreamInput): SelfIterationSupervisorEventStreamState {
  const [stream, setStream] = useState<Nullable<SelfIterationSupervisorEventStream>>(null)
  const [isLoading, setIsLoading] = useState(false)
  const [error, setError] = useState<Nullable<string>>(null)
  const { abandonInFlightRequests, completeIfActive, isActive, start } = useMonotonicAsyncRequest()

  const refresh = useCallback(async (): Promise<void> => {
    if (!enabled || !workspaceRoot || !taskId) {
      abandonInFlightRequests()
      setStream(null)
      setError(null)
      setIsLoading(false)
      return
    }

    const gen = start()
    try {
      setIsLoading(true)
      setError(null)
      const next = Result.unwrap(
        await rendererIpc.selfIteration.getSelfIterationSupervisorEventStream({
          workspaceRoot,
          taskId,
          runId: toOptional(runId),
          sessionId: toOptional(sessionId),
          eventLimit: 120,
          runLimit: 10,
        })
      )
      if (!isActive(gen)) return
      setStream(next)
    } catch (nextError) {
      if (!isActive(gen)) return
      setError(
        nextError instanceof Error
          ? nextError.message
          : 'Failed to load supervisor event stream'
      )
    } finally {
      completeIfActive(gen, () => setIsLoading(false))
    }
  }, [
    abandonInFlightRequests,
    completeIfActive,
    enabled,
    isActive,
    runId,
    sessionId,
    start,
    taskId,
    workspaceRoot,
  ])

  useEffect(() => {
    void refresh()
  }, [refresh])

  const refreshLatest = useLatest(refresh)
  useInterval(
    () => {
      void refreshLatest.current()
    },
    enabled && workspaceRoot && taskId ? 2000 : undefined
  )

  return {
    stream,
    isLoading,
    error,
    refresh,
  }
}
