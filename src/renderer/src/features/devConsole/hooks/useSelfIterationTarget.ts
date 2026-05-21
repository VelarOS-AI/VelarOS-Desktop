import { useCallback, useEffect, useMemo, useState } from 'react'

import { Result } from '@shared/result'
import type {
  SelfIterationTargetChangedEvent,
  SelfIterationTargetDiagnostic,
  SelfIterationTargetProcessState,
} from '@shared/types'
import { useMemoizedFn, useMonotonicAsyncRequest } from '@hooks/generic'
import { rendererIpc } from '@/ipc'

export interface SelfIterationTargetState {
  target: Nullable<SelfIterationTargetProcessState>
  diagnostic: Nullable<SelfIterationTargetDiagnostic>
  isLoading: boolean
  isMutating: boolean
  error: Nullable<string>
  refresh: () => Promise<Nullable<SelfIterationTargetDiagnostic>>
  start: (
    command?: string,
    options?: { runId?: string; objective?: string; useWorktree?: boolean }
  ) => Promise<Nullable<SelfIterationTargetProcessState>>
  stop: (force?: boolean) => Promise<Nullable<SelfIterationTargetProcessState>>
}

function matchesTargetChange(
  event: SelfIterationTargetChangedEvent,
  workspaceRoot: string
): boolean {
  return !event.workspaceRoot || event.workspaceRoot === workspaceRoot
}

export function useSelfIterationTarget(
  workspaceRoot: Nullable<string>,
  chatSessionId: Nullable<string>
): SelfIterationTargetState {
  const [target, setTarget] = useState<Nullable<SelfIterationTargetProcessState>>(null)
  const [diagnostic, setDiagnostic] = useState<Nullable<SelfIterationTargetDiagnostic>>(null)
  const [isLoading, setIsLoading] = useState(false)
  const [isMutating, setIsMutating] = useState(false)
  const [error, setError] = useState<Nullable<string>>(null)

  const {
    abandonInFlightRequests,
    completeIfActive,
    isActive,
    start: startRefreshGeneration,
  } = useMonotonicAsyncRequest()

  const mutateTargetSession = useMemoizedFn(
    async (
      runner: () => Promise<SelfIterationTargetProcessState>,
      failureHint: string,
    ): Promise<SelfIterationTargetProcessState> => {
      setIsMutating(true)
      setError(null)

      try {
        return await runner()
      } catch (nextError) {
        setError(nextError instanceof Error ? nextError.message : failureHint)
        throw nextError
      } finally {
        setIsMutating(false)
      }
    },
  )

  const refresh = useCallback(async (): Promise<Nullable<SelfIterationTargetDiagnostic>> => {
    if (!workspaceRoot || !chatSessionId) {
      abandonInFlightRequests()
      setTarget(null)
      setDiagnostic(null)
      setError(null)
      setIsLoading(false)
      return null
    }

    const generation = startRefreshGeneration()
    try {
      setIsLoading(true)
      setError(null)
      const [nextTarget, nextDiagnostic] = await Promise.all([
        rendererIpc.selfIteration.getSelfIterationTargetState({ workspaceRoot, chatSessionId }),
        rendererIpc.selfIteration.diagnoseSelfIterationTarget({ workspaceRoot, chatSessionId }),
      ])
      const targetState = Result.unwrap(nextTarget)
      const diagnosticState = Result.unwrap(nextDiagnostic)

      if (!isActive(generation)) {
        return null
      }

      setTarget(targetState)
      setDiagnostic(diagnosticState)
      return diagnosticState
    } catch (nextError) {
      if (!isActive(generation)) {
        return null
      }

      setError(nextError instanceof Error ? nextError.message : 'Failed to load target state')
      return null
    } finally {
      completeIfActive(generation, () => setIsLoading(false))
    }
  }, [
    abandonInFlightRequests,
    chatSessionId,
    completeIfActive,
    isActive,
    startRefreshGeneration,
    workspaceRoot,
  ])

  useEffect(() => {
    void refresh()
  }, [refresh])

  useEffect(() => {
    if (!workspaceRoot || !chatSessionId) return undefined

    return rendererIpc.selfIteration.onSelfIterationTargetChanged((event) => {
      if (matchesTargetChange(event, workspaceRoot)) {
        void refresh()
      }
    })
  }, [chatSessionId, refresh, workspaceRoot])

  const start = useCallback(
    async (
      command?: string,
      options: { runId?: string; objective?: string; useWorktree?: boolean } = {},
    ): Promise<Nullable<SelfIterationTargetProcessState>> => {
      if (!workspaceRoot || !chatSessionId) {
        return null
      }

      return mutateTargetSession(
        async (): Promise<SelfIterationTargetProcessState> => {
          const nextTarget = Result.unwrap(
            await rendererIpc.selfIteration.startSelfIterationTarget({
              workspaceRoot,
              chatSessionId,
              command,
              runId: options.runId,
              objective: options.objective,
              useWorktree: options.useWorktree,
            }),
          )

          const nextDiag = Result.unwrap(
            await rendererIpc.selfIteration.diagnoseSelfIterationTarget({ workspaceRoot, chatSessionId }),
          )
          setTarget(nextTarget)
          setDiagnostic(nextDiag)
          return nextTarget
        },
        'Failed to start target',
      )
    },
    [chatSessionId, mutateTargetSession, workspaceRoot],
  )

  const stop = useCallback(
    async (force = false): Promise<Nullable<SelfIterationTargetProcessState>> => {
      if (!workspaceRoot || !chatSessionId) {
        return null
      }

      return mutateTargetSession(
        async (): Promise<SelfIterationTargetProcessState> => {
          const nextTarget = Result.unwrap(
            await rendererIpc.selfIteration.stopSelfIterationTarget({
              workspaceRoot,
              chatSessionId,
              force,
            }),
          )

          const nextDiag = Result.unwrap(
            await rendererIpc.selfIteration.diagnoseSelfIterationTarget({ workspaceRoot, chatSessionId }),
          )
          setTarget(nextTarget)
          setDiagnostic(nextDiag)
          return nextTarget
        },
        'Failed to stop target',
      )
    },
    [chatSessionId, mutateTargetSession, workspaceRoot],
  )

  return useMemo(
    () => ({
      target,
      diagnostic,
      isLoading,
      isMutating,
      error,
      refresh,
      start,
      stop,
    }),
    [diagnostic, error, isLoading, isMutating, refresh, start, stop, target],
  )
}
