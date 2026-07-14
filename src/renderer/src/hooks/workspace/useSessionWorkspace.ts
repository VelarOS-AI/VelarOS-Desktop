import { useCallback, useEffect, useState } from 'react'

import { AppError } from '@velaros/core/error'
import { Result } from '@velaros/core/result'
import type { SystemOverview } from '@velaros/core/types'

import {
  useEventListener,
  useLatest,
  useMemoizedFn,
  useMonotonicAsyncRequest,
} from '@hooks/generic'
import { useStableTranslate } from '@hooks/useStableMessaging'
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
  overview: Nullable<SystemOverview>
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

function formatWorkspaceError(error: any, fallback: string): string {
  return AppError.from(error).message.trim() || fallback
}

export function useSessionWorkspace(
  sessionId: string,
  refreshKey?: number
): UseSessionWorkspaceResult {
  const { tLatest } = useStableTranslate()
  const [overview, setOverview] = useState<Nullable<SystemOverview>>(null)
  const [persistedWorkspace, setPersistedWorkspace] = useState<PersistedSessionWorkspace>(() =>
    loadPersistedSessionWorkspace(sessionId)
  )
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

      setOverview(nextOverview)
      setPersistedWorkspace(loadPersistedSessionWorkspace(owningSessionId))
    } catch (err) {
      if (!isActive(generation) || sessionIdRef.current !== owningSessionId) return

      setError(formatWorkspaceError(err, tLatest.current('workspace.operationFailed')))
    } finally {
      completeIfActive(generation, () => setIsLoading(false))
    }
  }, [completeIfActive, isActive, sessionId, start])

  const pickAndAddRoot = useCallback(async (): Promise<Nullable<string>> => {
    let addedRootPath: Nullable<string> = null

    await mutateWorkspaceOverview(async (): Promise<void> => {
      const owningSessionId = sessionId
      const pickedPath = Result.unwrap(await rendererIpc.workspace.pickDirectory())
      if (!pickedPath) return

      const normalizedPath = pickedPath.trim()
      if (!normalizedPath) return

      if (sessionIdRef.current !== owningSessionId) return

      const nextOverview = Result.unwrap(
        await rendererIpc.workspace.addWorkspaceRoot(owningSessionId, normalizedPath)
      )

      if (sessionIdRef.current !== owningSessionId) return

      setPersistedWorkspace(persistSessionWorkspaceOverview(owningSessionId, nextOverview))
      setOverview(nextOverview)
      addedRootPath = normalizedPath
    })

    return addedRootPath
  }, [mutateWorkspaceOverview, sessionId])

  const pickProjectDirectory = useCallback(async (): Promise<Nullable<string>> => {
    const owningSessionId = sessionId
    setIsMutating(true)
    setError(null)

    try {
      const pickedPath = Result.unwrap(await rendererIpc.workspace.pickDirectory())
      if (sessionIdRef.current !== owningSessionId) return null

      const normalizedPath = pickedPath?.trim()
      return normalizedPath ? normalizedPath : null
    } catch (err) {
      setError(formatWorkspaceError(err, tLatest.current('workspace.operationFailed')))
      return null
    } finally {
      setIsMutating(false)
    }
  }, [sessionId])

  const addRoot = useCallback(
    async (path: string, options?: { activate?: boolean }): Promise<void> => {
      await mutateWorkspaceOverview(async (): Promise<void> => {
        const owningSessionId = sessionId

        const nextOverview = Result.unwrap(
          await rendererIpc.workspace.addWorkspaceRoot(owningSessionId, path, options)
        )

        if (sessionIdRef.current !== owningSessionId) return

        setPersistedWorkspace(persistSessionWorkspaceOverview(owningSessionId, nextOverview))
        setOverview(nextOverview)
      })
    },
    [mutateWorkspaceOverview, sessionId]
  )

  const setActiveRoot = useCallback(
    async (path: string): Promise<void> => {
      await mutateWorkspaceOverview(async (): Promise<void> => {
        const owningSessionId = sessionId

        const nextOverview = Result.unwrap(
          await rendererIpc.workspace.setActiveWorkspaceRoot(owningSessionId, path)
        )

        if (sessionIdRef.current !== owningSessionId) return

        setPersistedWorkspace(persistSessionWorkspaceOverview(owningSessionId, nextOverview))
        setOverview(nextOverview)
      })
    },
    [mutateWorkspaceOverview, sessionId]
  )

  const enterBrowserSite = useCallback(
    async (url: string): Promise<void> => {
      await mutateWorkspaceOverview(async (): Promise<void> => {
        const owningSessionId = sessionId

        const nextOverview = Result.unwrap(await rendererIpc.workspace.enterBrowserSite(owningSessionId, url))

        if (sessionIdRef.current !== owningSessionId) return

        setPersistedWorkspace(persistSessionWorkspaceOverview(owningSessionId, nextOverview))
        setOverview(nextOverview)
      })
    },
    [mutateWorkspaceOverview, sessionId]
  )

  const setSystemWorkspaceActive = useCallback(async (): Promise<void> => {
    await mutateWorkspaceOverview(async (): Promise<void> => {
      const owningSessionId = sessionId

      const nextOverview = Result.unwrap(
        await rendererIpc.workspace.setSystemWorkspaceActive(owningSessionId)
      )

      if (sessionIdRef.current !== owningSessionId) return

      setPersistedWorkspace(persistSessionWorkspaceOverview(owningSessionId, nextOverview))
      setOverview(nextOverview)
    })
  }, [mutateWorkspaceOverview, sessionId])

  const leaveBrowserSite = useCallback(async (): Promise<void> => {
    await mutateWorkspaceOverview(
      async (): Promise<void> => {
        const owningSessionId = sessionId

        const nextOverview = Result.unwrap(await rendererIpc.workspace.leaveBrowserSite(owningSessionId))

        if (sessionIdRef.current !== owningSessionId) return

        setPersistedWorkspace(persistSessionWorkspaceOverview(owningSessionId, nextOverview))
        setOverview(nextOverview)
      },
      { rethrow: true }
    )
  }, [mutateWorkspaceOverview, sessionId])

  const onSessionWorkspaceChanged = useMemoizedFn((event: Event): void => {
    const detail = (event as CustomEvent<SessionWorkspaceChangedEventDetail>).detail
    if (detail.sessionId !== sessionId) return

    setOverview(detail.overview)
    setPersistedWorkspace(loadPersistedSessionWorkspace(sessionId))
    setError(null)
  })

  useEventListener(SESSION_WORKSPACE_CHANGED_EVENT, onSessionWorkspaceChanged)

  useEffect(() => {
    void refresh()
  }, [refresh, refreshKey])

  useEffect(() => rendererIpc.workspace.onBrowserSiteChanged((event) => {
      if (event.sessionId !== sessionId) return

      setPersistedWorkspace(
        persistSessionWorkspaceOverview(sessionId, event.overview, event.navigationHistory)
      )
      setOverview(event.overview)
      setError(null)
    }), [sessionId])

  useEffect(() => rendererIpc.workspace.onWorkspaceRootsChanged((event) => {
      if (event.sessionId !== sessionId) return

      setPersistedWorkspace(persistSessionWorkspaceOverview(sessionId, event.overview))
      setOverview(event.overview)
      setError(null)
    }), [sessionId])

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
