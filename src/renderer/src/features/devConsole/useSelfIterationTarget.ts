import { useCallback, useEffect, useMemo, useState } from 'react'
import { Result } from '@shared/result'
import type { SelfIterationTargetDiagnostic, SelfIterationTargetProcessState } from '@shared/types'

interface SelfIterationTargetState {
  target: SelfIterationTargetProcessState | null
  diagnostic: SelfIterationTargetDiagnostic | null
  isLoading: boolean
  isMutating: boolean
  error: string | null
  refresh: () => Promise<SelfIterationTargetDiagnostic | null>
  start: (
    command?: string,
    options?: { runId?: string; objective?: string; useWorktree?: boolean }
  ) => Promise<SelfIterationTargetProcessState | null>
  stop: (force?: boolean) => Promise<SelfIterationTargetProcessState | null>
}

function isLiveStatus(status: SelfIterationTargetProcessState['status']): boolean {
  return status === 'starting' || status === 'running' || status === 'stopping'
}

export function useSelfIterationTarget(workspaceRoot: string | null): SelfIterationTargetState {
  const [target, setTarget] = useState<SelfIterationTargetProcessState | null>(null)
  const [diagnostic, setDiagnostic] = useState<SelfIterationTargetDiagnostic | null>(null)
  const [isLoading, setIsLoading] = useState(false)
  const [isMutating, setIsMutating] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const refresh = useCallback(async (): Promise<SelfIterationTargetDiagnostic | null> => {
    if (!workspaceRoot) {
      setTarget(null)
      setDiagnostic(null)
      return null
    }

    try {
      setIsLoading(true)
      setError(null)
      const [nextTarget, nextDiagnostic] = await Promise.all([
        window.api.getSelfIterationTargetState({ workspaceRoot }),
        window.api.diagnoseSelfIterationTarget({ workspaceRoot }),
      ])
      const targetState = Result.unwrap(nextTarget)
      const diagnosticState = Result.unwrap(nextDiagnostic)
      setTarget(targetState)
      setDiagnostic(diagnosticState)
      return diagnosticState
    } catch (nextError) {
      setError(nextError instanceof Error ? nextError.message : 'Failed to load target state')
      return null
    } finally {
      setIsLoading(false)
    }
  }, [workspaceRoot])

  useEffect(() => {
    void refresh()
  }, [refresh])

  useEffect(() => {
    if (!workspaceRoot || (target && !isLiveStatus(target.status))) {
      return
    }

    const timer = window.setInterval(() => {
      void refresh()
    }, 2000)

    return () => {
      window.clearInterval(timer)
    }
  }, [refresh, target, workspaceRoot])

  const start = useCallback(
    async (
      command?: string,
      options: { runId?: string; objective?: string; useWorktree?: boolean } = {}
    ): Promise<SelfIterationTargetProcessState | null> => {
      if (!workspaceRoot) {
        return null
      }

      try {
        setIsMutating(true)
        setError(null)
        const nextTarget = Result.unwrap(
          await window.api.startSelfIterationTarget({
            workspaceRoot,
            command,
            runId: options.runId,
            objective: options.objective,
            useWorktree: options.useWorktree,
          })
        )
        setTarget(nextTarget)
        setDiagnostic(
          Result.unwrap(await window.api.diagnoseSelfIterationTarget({ workspaceRoot }))
        )
        return nextTarget
      } catch (nextError) {
        setError(nextError instanceof Error ? nextError.message : 'Failed to start target')
        throw nextError
      } finally {
        setIsMutating(false)
      }
    },
    [workspaceRoot]
  )

  const stop = useCallback(
    async (force = false): Promise<SelfIterationTargetProcessState | null> => {
      if (!workspaceRoot) {
        return null
      }

      try {
        setIsMutating(true)
        setError(null)
        const nextTarget = Result.unwrap(
          await window.api.stopSelfIterationTarget({
            workspaceRoot,
            force,
          })
        )
        setTarget(nextTarget)
        setDiagnostic(
          Result.unwrap(await window.api.diagnoseSelfIterationTarget({ workspaceRoot }))
        )
        return nextTarget
      } catch (nextError) {
        setError(nextError instanceof Error ? nextError.message : 'Failed to stop target')
        throw nextError
      } finally {
        setIsMutating(false)
      }
    },
    [workspaceRoot]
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
    [diagnostic, error, isLoading, isMutating, refresh, start, stop, target]
  )
}
