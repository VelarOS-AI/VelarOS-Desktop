import { useCallback, useEffect, useState } from 'react'
import { AppError } from '@shared/error'
import { Result } from '@shared/result'
import type { SystemOverview } from '@shared/types'
import { useI18n } from '@/i18n'
import {
  ensureSessionWorkspaceHydrated,
  loadPersistedSessionWorkspace,
  type PersistedSessionWorkspace,
  persistSessionWorkspaceOverview,
  subscribeSessionWorkspaceChanged,
} from './sessionWorkspacePersistence'

interface UseSessionWorkspaceResult {
  overview: SystemOverview | null
  persistedWorkspace: PersistedSessionWorkspace
  isLoading: boolean
  isMutating: boolean
  error: string | null
  refresh: () => Promise<void>
  addRoot: (path: string) => Promise<void>
  pickAndAddRoot: () => Promise<void>
  setActiveRoot: (path: string) => Promise<void>
  enterBrowserSite: (url: string) => Promise<void>
  leaveBrowserSite: () => Promise<void>
}

function formatWorkspaceError(error: unknown, fallback: string): string {
  return AppError.from(error).message.trim() || fallback
}

export function useSessionWorkspace(
  sessionId: string,
  refreshKey?: number
): UseSessionWorkspaceResult {
  const { t } = useI18n()
  const [overview, setOverview] = useState<SystemOverview | null>(null)
  const [persistedWorkspace, setPersistedWorkspace] = useState<PersistedSessionWorkspace>(() =>
    loadPersistedSessionWorkspace(sessionId)
  )
  const [isLoading, setIsLoading] = useState(false)
  const [isMutating, setIsMutating] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const refresh = useCallback(async (): Promise<void> => {
    setIsLoading(true)
    setError(null)

    try {
      const nextOverview = await ensureSessionWorkspaceHydrated(sessionId)
      setOverview(nextOverview)
      setPersistedWorkspace(loadPersistedSessionWorkspace(sessionId))
    } catch (err) {
      setError(formatWorkspaceError(err, t('workspace.operationFailed')))
    } finally {
      setIsLoading(false)
    }
  }, [sessionId])

  const pickAndAddRoot = useCallback(async (): Promise<void> => {
    setIsMutating(true)
    setError(null)

    try {
      const pickedPath = Result.unwrap(await window.api.pickDirectory())
      if (!pickedPath) {
        return
      }

      const nextOverview = Result.unwrap(await window.api.addWorkspaceRoot(sessionId, pickedPath))
      setPersistedWorkspace(persistSessionWorkspaceOverview(sessionId, nextOverview))
      setOverview(nextOverview)
    } catch (err) {
      setError(formatWorkspaceError(err, t('workspace.operationFailed')))
    } finally {
      setIsMutating(false)
    }
  }, [sessionId])

  const addRoot = useCallback(
    async (path: string): Promise<void> => {
      setIsMutating(true)
      setError(null)

      try {
        const nextOverview = Result.unwrap(await window.api.addWorkspaceRoot(sessionId, path))
        setPersistedWorkspace(persistSessionWorkspaceOverview(sessionId, nextOverview))
        setOverview(nextOverview)
      } catch (err) {
        setError(formatWorkspaceError(err, t('workspace.operationFailed')))
      } finally {
        setIsMutating(false)
      }
    },
    [sessionId, t]
  )

  const setActiveRoot = useCallback(
    async (path: string): Promise<void> => {
      setIsMutating(true)
      setError(null)

      try {
        const nextOverview = Result.unwrap(await window.api.setActiveWorkspaceRoot(sessionId, path))
        setPersistedWorkspace(persistSessionWorkspaceOverview(sessionId, nextOverview))
        setOverview(nextOverview)
      } catch (err) {
        setError(formatWorkspaceError(err, t('workspace.operationFailed')))
      } finally {
        setIsMutating(false)
      }
    },
    [refresh, sessionId]
  )

  const enterBrowserSite = useCallback(
    async (url: string): Promise<void> => {
      setIsMutating(true)
      setError(null)

      try {
        const nextOverview = Result.unwrap(await window.api.enterBrowserSite(sessionId, url))
        setPersistedWorkspace(persistSessionWorkspaceOverview(sessionId, nextOverview))
        setOverview(nextOverview)
      } catch (err) {
        setError(formatWorkspaceError(err, t('workspace.operationFailed')))
      } finally {
        setIsMutating(false)
      }
    },
    [sessionId, t]
  )

  const leaveBrowserSite = useCallback(async (): Promise<void> => {
    setIsMutating(true)
    setError(null)

    try {
      const nextOverview = Result.unwrap(await window.api.leaveBrowserSite(sessionId))
      setPersistedWorkspace(persistSessionWorkspaceOverview(sessionId, nextOverview))
      setOverview(nextOverview)
    } catch (err) {
      setError(formatWorkspaceError(err, t('workspace.operationFailed')))
      throw err
    } finally {
      setIsMutating(false)
    }
  }, [sessionId, t])

  useEffect(() => {
    void refresh()
  }, [refresh, refreshKey])

  useEffect(() => {
    return window.api.onBrowserSiteChanged((event) => {
      if (event.sessionId !== sessionId) {
        return
      }

      setPersistedWorkspace(
        persistSessionWorkspaceOverview(sessionId, event.overview, event.navigationHistory)
      )
      setOverview(event.overview)
      setError(null)
    })
  }, [sessionId])

  useEffect(() => {
    return subscribeSessionWorkspaceChanged((event) => {
      if (event.sessionId !== sessionId) {
        return
      }

      setOverview(event.overview)
      setPersistedWorkspace(loadPersistedSessionWorkspace(sessionId))
      setError(null)
    })
  }, [sessionId])

  return {
    overview,
    persistedWorkspace,
    isLoading,
    isMutating,
    error,
    refresh,
    addRoot,
    pickAndAddRoot,
    setActiveRoot,
    enterBrowserSite,
    leaveBrowserSite,
  }
}
