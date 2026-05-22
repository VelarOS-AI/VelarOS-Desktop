import { useCallback, useEffect, useMemo, useState } from 'react'

import { Result } from '@shared/result'
import type {
  AiManagerActionHistory,
  AiManagerDirectiveHistory,
  AiManagerHistoryChangedEvent,
} from '@shared/types'
import { useMonotonicAsyncRequest } from '@hooks/generic'
import { buildAiManagerMonitorMessages } from '@/features/devConsole/aiManager/externalAiMonitorTimeline'
import { rendererIpc } from '@/ipc'

export interface AiManagerHistoryInput {
  workspaceRoot: Nullable<string>
  taskId: Nullable<string>
  enabled?: boolean
}

export interface AiManagerHistoryState {
  directives: Nullable<AiManagerDirectiveHistory>
  actions: Nullable<AiManagerActionHistory>
  items: ReturnType<typeof buildAiManagerMonitorMessages>
  isLoading: boolean
  error: Nullable<string>
  refresh: () => Promise<void>
}

function matchesHistoryChange(
  event: AiManagerHistoryChangedEvent,
  input: Pick<AiManagerHistoryInput, 'workspaceRoot' | 'taskId'>
): boolean {
  const eventWorkspaceRoot = event.target.workspaceRoot ?? event.workspaceRoot
  return (
    (event.workspaceRoot === input.workspaceRoot || eventWorkspaceRoot === input.workspaceRoot) &&
    (!input.taskId || event.taskId === input.taskId)
  )
}

export function useAiManagerHistory({
  workspaceRoot,
  taskId,
  enabled = true,
}: AiManagerHistoryInput): AiManagerHistoryState {
  const [directives, setDirectives] = useState<Nullable<AiManagerDirectiveHistory>>(null)
  const [actions, setActions] = useState<Nullable<AiManagerActionHistory>>(null)
  const [isLoading, setIsLoading] = useState(false)
  const [error, setError] = useState<Nullable<string>>(null)
  const { abandonInFlightRequests, completeIfActive, isActive, start } = useMonotonicAsyncRequest()

  const refresh = useCallback(async (): Promise<void> => {
    if (!enabled || !workspaceRoot) {
      abandonInFlightRequests()
      setDirectives(null)
      setActions(null)
      setError(null)
      setIsLoading(false)
      return
    }

    const request = {
      workspaceRoot,
      taskId: toOptional(taskId),
      limit: 80,
    }
    const gen = start()
    try {
      setIsLoading(true)
      setError(null)
      const [nextDirectives, nextActions] = await Promise.all([
        rendererIpc.selfIteration.getAiManagerDirectiveHistory(request),
        rendererIpc.selfIteration.getAiManagerActionHistory(request),
      ])
      if (!isActive(gen)) return
      setDirectives(Result.unwrap(nextDirectives))
      setActions(Result.unwrap(nextActions))
    } catch (nextError) {
      if (!isActive(gen)) return
      setError(nextError instanceof Error ? nextError.message : 'Failed to load AI manager history')
    } finally {
      completeIfActive(gen, () => setIsLoading(false))
    }
  }, [abandonInFlightRequests, completeIfActive, enabled, isActive, start, taskId, workspaceRoot])

  useEffect(() => {
    void refresh()
  }, [refresh])

  useEffect(() => {
    if (!enabled || !workspaceRoot) return undefined

    return rendererIpc.selfIteration.onAiManagerHistoryChanged((event) => {
      if (matchesHistoryChange(event, { workspaceRoot, taskId })) {
        void refresh()
      }
    })
  }, [enabled, refresh, taskId, workspaceRoot])

  const items = useMemo(
    () => buildAiManagerMonitorMessages({ directives, actions }),
    [actions, directives]
  )

  return {
    directives,
    actions,
    items,
    isLoading,
    error,
    refresh,
  }
}
