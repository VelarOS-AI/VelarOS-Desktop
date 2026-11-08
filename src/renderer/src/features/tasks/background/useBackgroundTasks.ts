/** 系统任务页的后台进程投影；只复用 Host system IPC，不依赖任何可选 Mod。 */
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { SystemBackgroundTaskRecord } from '@velaros/ipc'

import { isEmpty } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'
import { Result } from '@velaros-ai/velaros/core/result'

import { rendererIpc } from '@/ipc'

interface UseBackgroundTasksOptions {
  /** 跨进程回来的错误原样交给调用方，由它按界面语言翻译。 */
  onError: (error: unknown) => void
  sessionIds: string[]
}

interface UseBackgroundTasksReturn {
  tasks: SystemBackgroundTaskRecord[]
  loading: boolean
  error: Nullable<AppError>
  refresh: () => Promise<void>
  terminate: (task: SystemBackgroundTaskRecord, force?: boolean) => Promise<boolean>
}

interface BackgroundTaskScope {
  sessionIds: string[]
}

interface BackgroundTaskOwner {
  scope: BackgroundTaskScope
  request: Nullable<symbol>
  refresh: () => Promise<void>
}

interface BackgroundTaskSnapshot {
  scope: BackgroundTaskScope
  tasks: SystemBackgroundTaskRecord[]
  loading: boolean
  error: Nullable<AppError>
}

export function useBackgroundTasks({
  onError,
  sessionIds,
}: UseBackgroundTasksOptions): UseBackgroundTasksReturn {
  const scope = useMemo<BackgroundTaskScope>(() => ({ sessionIds }), [sessionIds])
  const currentOwner = useRef<Nullable<BackgroundTaskOwner>>(null)
  const [snapshot, setSnapshot] = useState<BackgroundTaskSnapshot>({
    scope,
    tasks: [],
    loading: !isEmpty(sessionIds),
    error: null,
  })
  const onErrorRef = useRef(onError)
  useLayoutEffect(() => {
    onErrorRef.current = onError
  }, [onError])

  const refresh = useCallback(async (): Promise<void> => {
    const owner = currentOwner.current
    if (owner?.scope !== scope) return
    const request = Symbol('background-tasks')
    owner.request = request
    if (isEmpty(scope.sessionIds)) {
      setSnapshot({ scope, tasks: [], loading: false, error: null })
      return
    }
    setSnapshot((current) => ({
      scope,
      tasks: current.scope === scope ? current.tasks : [],
      loading: true,
      error: null,
    }))
    try {
      const result = await rendererIpc.chat.listBackgroundTasks(scope.sessionIds, {
        limit: 100,
        onlyRunning: true,
      })
      if (currentOwner.current !== owner || owner.request !== request) return
      const tasks = Result.unwrap(result)
      setSnapshot({ scope, tasks, loading: false, error: null })
    } catch (error) {
      if (currentOwner.current !== owner || owner.request !== request) return
      const failure = AppError.from(error, 'IPC')
      setSnapshot((current) => ({ ...current, loading: false, error: failure }))
      onErrorRef.current(failure)
    }
  }, [scope])

  useLayoutEffect(() => {
    const owner: BackgroundTaskOwner = { scope, request: null, refresh }
    currentOwner.current = owner
    void refresh()
    const unsubscribe = rendererIpc.chat.onBackgroundTasksChanged(() => {
      void refresh()
    })
    return () => {
      if (currentOwner.current === owner) currentOwner.current = null
      unsubscribe()
    }
  }, [refresh, scope])

  const terminate = useCallback(
    async (task: SystemBackgroundTaskRecord, force = false): Promise<boolean> => {
      if (currentOwner.current?.scope !== scope) return false
      try {
        Result.unwrap(
          await rendererIpc.chat.terminateBackgroundTask(task.sessionId ?? '', task.id, { force })
        )
      } catch (error) {
        if (currentOwner.current) onErrorRef.current(error)
        return false
      }
      // 操作已真实提交；只重读当前提交的页面，不能重新准入旧 scope。
      await currentOwner.current?.refresh()
      return true
    },
    [scope]
  )

  return {
    tasks: snapshot.scope === scope ? snapshot.tasks : [],
    loading: snapshot.scope === scope ? snapshot.loading : !isEmpty(scope.sessionIds),
    error: snapshot.scope === scope ? snapshot.error : null,
    refresh,
    terminate,
  }
}
