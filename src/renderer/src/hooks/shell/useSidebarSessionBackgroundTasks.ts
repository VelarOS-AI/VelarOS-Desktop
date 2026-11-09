import { useCallback, useLayoutEffect, useRef, useState } from 'react'

import { isEmpty, Log } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'
import { Result } from '@velaros-ai/velaros/core/result'

import { rendererIpc } from '@/ipc'

interface UseSidebarSessionBackgroundTasksOptions {
  enabled: boolean
}

interface UseSidebarSessionBackgroundTasksResult {
  runningSessionIds: ReadonlySet<string>
  error: Nullable<AppError>
  refresh: () => Promise<void>
}

interface SidebarBackgroundScope {
  sessionIds: readonly string[]
  enabled: boolean
}

interface SidebarBackgroundOwner {
  scope: SidebarBackgroundScope
  latestRequest: Nullable<symbol>
}

interface SidebarBackgroundSnapshot {
  scope: SidebarBackgroundScope
  runningSessionIds: ReadonlySet<string>
  error: Nullable<AppError>
}

const EmptyRunningSessionIds: ReadonlySet<string> = new Set()
const log = Log.tag('sidebar-background-tasks')

export function useSidebarSessionBackgroundTasks(
  sessionIds: readonly string[],
  { enabled }: UseSidebarSessionBackgroundTasksOptions
): UseSidebarSessionBackgroundTasksResult {
  const members = new Set(sessionIds)
  const [scope, setScope] = useState<SidebarBackgroundScope>(() => ({
    sessionIds: [...members],
    enabled,
  }))
  if (
    scope.enabled !== enabled ||
    scope.sessionIds.length !== members.size ||
    scope.sessionIds.some((id) => !members.has(id))
  ) {
    setScope({ sessionIds: [...members], enabled })
  }
  const currentOwner = useRef<Nullable<SidebarBackgroundOwner>>(null)
  const [snapshot, setSnapshot] = useState<SidebarBackgroundSnapshot>({
    scope,
    runningSessionIds: EmptyRunningSessionIds,
    error: null,
  })

  const refresh = useCallback(async (): Promise<void> => {
    const owner = currentOwner.current
    if (!owner) return
    const request = Symbol('sidebar-background-read')
    owner.latestRequest = request
    const isCurrent = (): boolean =>
      currentOwner.current === owner && owner.latestRequest === request
    setSnapshot((current) =>
      isCurrent()
        ? {
            scope: owner.scope,
            runningSessionIds:
              current.scope === owner.scope ? current.runningSessionIds : EmptyRunningSessionIds,
            error: null,
          }
        : current
    )

    try {
      const tasks = Result.unwrap(
        await rendererIpc.chat.listBackgroundTasks([...owner.scope.sessionIds], {
          onlyRunning: true,
        })
      )
      if (!isCurrent()) return
      const runningSessionIds = new Set(
        tasks.flatMap((task) => (task.sessionId ? [task.sessionId] : []))
      )
      setSnapshot((current) =>
        isCurrent()
          ? {
              scope: owner.scope,
              runningSessionIds,
              error: null,
            }
          : current
      )
    } catch (error) {
      log.caught('Load sidebar background tasks failed', error)
      if (!isCurrent()) return
      const failure = AppError.from(error, 'IPC')
      setSnapshot((current) =>
        isCurrent()
          ? {
              scope: owner.scope,
              runningSessionIds:
                current.scope === owner.scope ? current.runningSessionIds : EmptyRunningSessionIds,
              error: failure,
            }
          : current
      )
    }
  }, [])

  useLayoutEffect(() => {
    if (!scope.enabled || isEmpty(scope.sessionIds)) return undefined
    const owner: SidebarBackgroundOwner = { scope, latestRequest: null }
    currentOwner.current = owner
    const unsubscribe = rendererIpc.chat.onBackgroundTasksChanged((event) => {
      if (
        currentOwner.current !== owner ||
        !event.sessionId ||
        !scope.sessionIds.includes(event.sessionId)
      )
        return
      void refresh()
    })
    void refresh()
    return () => {
      if (currentOwner.current === owner) currentOwner.current = null
      unsubscribe()
    }
  }, [refresh, scope])

  const current = scope.enabled && snapshot.scope === scope
  return {
    runningSessionIds: current ? snapshot.runningSessionIds : EmptyRunningSessionIds,
    error: current ? snapshot.error : null,
    refresh,
  }
}
