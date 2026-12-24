/** Main 持有资源元数据；renderer 只订阅当前会话的概览。 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { DesktopSpaceOverview } from '@velaros/ipc'

import { Log } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'
import { Result } from '@velaros-ai/velaros/core/result'

import { rendererIpc } from '@/ipc'

export function useSessionWorkspace(sessionId: string, enabled = true) {
  const scope = useMemo(() => ({ sessionId, enabled }), [sessionId, enabled])
  const owner = useRef<Nullable<{ scope: typeof scope; revision: number }>>(null)
  const [state, setState] = useState<{
    scope: typeof scope
    overview: Nullable<DesktopSpaceOverview>
    error: Nullable<AppError>
    loading: boolean
  }>({ scope, overview: null, error: null, loading: false })
  const refresh = useCallback(async (): Promise<void> => {
    const request = owner.current
    if (!enabled || !request || request.scope !== scope) return
    const revision = ++request.revision
    setState((current) => ({ ...current, loading: true, error: null }))
    try {
      const overview = Result.unwrap(await rendererIpc.desktop.getDesktopSpaceOverview(sessionId))
      if (owner.current !== request || request.revision !== revision) return
      setState({ scope, overview, error: null, loading: false })
    } catch (error) {
      Log.tag('SessionResources').caught('读取会话资源失败', error)
      if (owner.current === request && request.revision === revision)
        setState({ scope, overview: null, error: AppError.from(error), loading: false })
    }
  }, [enabled, scope, sessionId])
  useEffect(() => {
    if (!enabled) return
    const request = { scope, revision: 0 }
    owner.current = request
    const stop = rendererIpc.project.onProjectRootsChanged((event) => {
      if (event.sessionId !== sessionId || owner.current !== request) return
      request.revision++
      setState({ scope, overview: event.overview, loading: false, error: null })
    })
    void refresh()
    return () => {
      if (owner.current === request) owner.current = null
      stop()
    }
  }, [enabled, refresh, scope, sessionId])
  const current = enabled && state.scope === scope
  return {
    overview: current ? state.overview : null,
    error: current ? state.error : null,
    loading: enabled && (!current || state.loading || (!state.overview && !state.error)),
    refresh,
  }
}
