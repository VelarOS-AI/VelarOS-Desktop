import { useCallback, useEffect, useState } from 'react'
import type { DesktopSpaceOverview } from '@velaros/ipc'

import { AppError } from '@velaros-ai/core/error'
import { Result } from '@velaros-ai/core/result'

import {
  useEventListener,
  useLatest,
  useMemoizedFn,
  useMonotonicAsyncRequest,
} from '@/hooks/generic'
import { useStableTranslate } from '@/hooks/useStableMessaging'
import { rendererIpc } from '@/ipc'

import { ensureSessionWorkspaceHydratedWithIpc } from './sessionWorkspace/hydrationIpc'
import {
  loadPersistedSessionWorkspace,
  type PersistedSessionWorkspace,
  persistSessionWorkspaceOverview,
  SESSION_WORKSPACE_CHANGED_EVENT,
  type SessionWorkspaceChangedEventDetail,
} from './sessionWorkspacePersistence'

interface UseSessionWorkspaceResult {
  overview: Nullable<DesktopSpaceOverview>
  persistedWorkspace: PersistedSessionWorkspace
  isLoading: boolean
  isMutating: boolean
  error: Nullable<string>
  refresh: () => Promise<void>
  addRoot: (path: string, options?: { activate?: boolean }) => Promise<void>
  pickProjectDirectory: () => Promise<Nullable<string>>
  pickAndAddRoot: () => Promise<Nullable<string>>
  setActiveRoot: (path: string) => Promise<void>
  setSystemWorkspaceActive: () => Promise<void>
  enterBrowserSite: (url: string) => Promise<void>
  leaveBrowserSite: () => Promise<void>
}

interface SessionWorkspaceViewState {
  sessionId: string
  overview: Nullable<DesktopSpaceOverview>
  persistedWorkspace: PersistedSessionWorkspace
}

function formatWorkspaceError(error: any, fallback: string): string {
  return AppError.from(error).message.trim() || fallback
}

export function useSessionWorkspace(
  sessionId: string,
  refreshKey?: number
): UseSessionWorkspaceResult {
  const { tLatest } = useStableTranslate()
  const [viewState, setViewState] = useState<SessionWorkspaceViewState>(() => ({
    sessionId,
    overview: null,
    persistedWorkspace: loadPersistedSessionWorkspace(sessionId),
  }))
  // session 切换发生在 hydration 之前。旧 overview 绝不能在这段窗口里冒充新成员的状态，
  // 否则旧浏览器 context 会让新建的 system/project 工作区继续挂载浏览器舞台。
  const activeViewState =
    viewState.sessionId === sessionId
      ? viewState
      : {
          sessionId,
          overview: null,
          persistedWorkspace: loadPersistedSessionWorkspace(sessionId),
        }
  const { overview, persistedWorkspace } = activeViewState
  const [isLoading, setIsLoading] = useState(false)
  const [isMutating, setIsMutating] = useState(false)
  const [error, setError] = useState<Nullable<string>>(null)

  const sessionIdRef = useLatest(sessionId)

  const { completeIfActive, isActive, start } = useMonotonicAsyncRequest()

  const mutateWorkspaceOverview = useMemoizedFn(
    async (runner: () => Promise<void>, options?: { rethrow?: boolean }): Promise<void> => {
      setIsMutating(true)
      setError(null)

      try {
        await runner()
      } catch (err) {
        setError(formatWorkspaceError(err, tLatest.current('workspace.operationFailed')))
        if (options?.rethrow) {
          throw err
        }
      } finally {
        setIsMutating(false)
      }
    }
  )

  const refresh = useCallback(async (): Promise<void> => {
    const owningSessionId = sessionId
    const generation = start()
    setIsLoading(true)
    setError(null)

    try {
      const nextOverview = await ensureSessionWorkspaceHydratedWithIpc(owningSessionId)
      if (!isActive(generation) || sessionIdRef.current !== owningSessionId) return

      setViewState({
        sessionId: owningSessionId,
        overview: nextOverview,
        persistedWorkspace: loadPersistedSessionWorkspace(owningSessionId),
      })
    } catch (err) {
      if (!isActive(generation) || sessionIdRef.current !== owningSessionId) return

      setError(formatWorkspaceError(err, tLatest.current('workspace.operationFailed')))
    } finally {
      completeIfActive(generation, () => setIsLoading(false))
    }
  }, [completeIfActive, isActive, sessionId, sessionIdRef, start, tLatest])

  const pickAndAddRoot = useCallback(async (): Promise<Nullable<string>> => {
    let addedRootPath: Nullable<string> = null

    await mutateWorkspaceOverview(async (): Promise<void> => {
      const owningSessionId = sessionId
      const pickedPath = Result.unwrap(await rendererIpc.system.pickDirectory())
      if (!pickedPath) return

      const normalizedPath = pickedPath.trim()
      if (!normalizedPath) return

      if (sessionIdRef.current !== owningSessionId) return

      const nextOverview = Result.unwrap(
        await rendererIpc.project.addProjectRoot(owningSessionId, normalizedPath)
      )

      if (sessionIdRef.current !== owningSessionId) return

      setViewState({
        sessionId: owningSessionId,
        overview: nextOverview,
        persistedWorkspace: persistSessionWorkspaceOverview(owningSessionId, nextOverview),
      })
      addedRootPath = normalizedPath
    })

    return addedRootPath
  }, [mutateWorkspaceOverview, sessionId, sessionIdRef])

  const pickProjectDirectory = useCallback(async (): Promise<Nullable<string>> => {
    const owningSessionId = sessionId
    setIsMutating(true)
    setError(null)

    try {
      const pickedPath = Result.unwrap(await rendererIpc.system.pickDirectory())
      if (sessionIdRef.current !== owningSessionId) return null

      const normalizedPath = pickedPath?.trim()
      return normalizedPath ? normalizedPath : null
    } catch (err) {
      setError(formatWorkspaceError(err, tLatest.current('workspace.operationFailed')))
      return null
    } finally {
      setIsMutating(false)
    }
  }, [sessionId, sessionIdRef, tLatest])

  const addRoot = useCallback(
    async (path: string, options?: { activate?: boolean }): Promise<void> => {
      await mutateWorkspaceOverview(async (): Promise<void> => {
        const owningSessionId = sessionId

        const nextOverview = Result.unwrap(
          await rendererIpc.project.addProjectRoot(owningSessionId, path, options)
        )

        if (sessionIdRef.current !== owningSessionId) return

        setViewState({
          sessionId: owningSessionId,
          overview: nextOverview,
          persistedWorkspace: persistSessionWorkspaceOverview(owningSessionId, nextOverview),
        })
      })
    },
    [mutateWorkspaceOverview, sessionId, sessionIdRef]
  )

  const setActiveRoot = useCallback(
    async (path: string): Promise<void> => {
      await mutateWorkspaceOverview(async (): Promise<void> => {
        const owningSessionId = sessionId

        const nextOverview = Result.unwrap(
          await rendererIpc.project.setActiveProjectRoot(owningSessionId, path)
        )

        if (sessionIdRef.current !== owningSessionId) return

        setViewState({
          sessionId: owningSessionId,
          overview: nextOverview,
          persistedWorkspace: persistSessionWorkspaceOverview(owningSessionId, nextOverview),
        })
      })
    },
    [mutateWorkspaceOverview, sessionId, sessionIdRef]
  )

  const enterBrowserSite = useCallback(
    async (url: string): Promise<void> => {
      await mutateWorkspaceOverview(async (): Promise<void> => {
        const owningSessionId = sessionId

        const nextOverview = Result.unwrap(
          await rendererIpc.browser.enterBrowserSite(owningSessionId, url)
        )

        if (sessionIdRef.current !== owningSessionId) return

        setViewState({
          sessionId: owningSessionId,
          overview: nextOverview,
          persistedWorkspace: persistSessionWorkspaceOverview(owningSessionId, nextOverview),
        })
      })
    },
    [mutateWorkspaceOverview, sessionId, sessionIdRef]
  )

  const setSystemWorkspaceActive = useCallback(async (): Promise<void> => {
    await mutateWorkspaceOverview(async (): Promise<void> => {
      const owningSessionId = sessionId

      const nextOverview = Result.unwrap(
        await rendererIpc.system.setSystemWorkspaceActive(owningSessionId)
      )

      if (sessionIdRef.current !== owningSessionId) return

      setViewState({
        sessionId: owningSessionId,
        overview: nextOverview,
        persistedWorkspace: persistSessionWorkspaceOverview(owningSessionId, nextOverview),
      })
    })
  }, [mutateWorkspaceOverview, sessionId, sessionIdRef])

  const leaveBrowserSite = useCallback(async (): Promise<void> => {
    await mutateWorkspaceOverview(
      async (): Promise<void> => {
        const owningSessionId = sessionId

        const nextOverview = Result.unwrap(
          await rendererIpc.browser.leaveBrowserSite(owningSessionId)
        )

        if (sessionIdRef.current !== owningSessionId) return

        setViewState({
          sessionId: owningSessionId,
          overview: nextOverview,
          persistedWorkspace: persistSessionWorkspaceOverview(owningSessionId, nextOverview),
        })
      },
      { rethrow: true }
    )
  }, [mutateWorkspaceOverview, sessionId, sessionIdRef])

  const onSessionWorkspaceChanged = useMemoizedFn((event: Event): void => {
    const detail = (event as CustomEvent<SessionWorkspaceChangedEventDetail>).detail
    if (detail.sessionId !== sessionId) return

    setViewState({
      sessionId,
      overview: detail.overview,
      persistedWorkspace: loadPersistedSessionWorkspace(sessionId),
    })
    setError(null)
  })

  useEventListener(SESSION_WORKSPACE_CHANGED_EVENT, onSessionWorkspaceChanged)

  useEffect(() => {
    void refresh()
  }, [refresh, refreshKey])

  useEffect(
    () =>
      rendererIpc.browser.onBrowserSiteChanged((event) => {
        if (event.sessionId !== sessionId) return

        setViewState({
          sessionId,
          overview: event.overview,
          persistedWorkspace: persistSessionWorkspaceOverview(
            sessionId,
            event.overview,
            event.navigationHistory
          ),
        })
        setError(null)
      }),
    [sessionId]
  )

  useEffect(
    () =>
      rendererIpc.project.onProjectRootsChanged((event) => {
        if (event.sessionId !== sessionId) return

        setViewState({
          sessionId,
          overview: event.overview,
          persistedWorkspace: persistSessionWorkspaceOverview(sessionId, event.overview),
        })
        setError(null)
      }),
    [sessionId]
  )

  return {
    overview,
    persistedWorkspace,
    isLoading,
    isMutating,
    error,
    refresh,
    addRoot,
    pickProjectDirectory,
    pickAndAddRoot,
    setActiveRoot,
    setSystemWorkspaceActive,
    enterBrowserSite,
    leaveBrowserSite,
  }
}
