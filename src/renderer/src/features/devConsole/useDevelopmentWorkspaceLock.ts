import { useEffect, useMemo, useState } from 'react'
import { Result } from '@shared/result'
import type { SystemOverview } from '@shared/types'
import { useSessionWorkspace } from '@/hooks/workspace/useSessionWorkspace'

type DevelopmentWorkspaceLockStatus =
  | 'disabled'
  | 'loading'
  | 'locked'
  | 'locking'
  | 'unavailable'
  | 'error'

interface DevelopmentWorkspaceLock {
  developmentRoot: string | null
  activeRoot: string | null
  overview: SystemOverview | null
  status: DevelopmentWorkspaceLockStatus
  error: string | null
  refresh: () => Promise<void>
}

export function useDevelopmentWorkspaceLock(
  sessionId: string,
  refreshKey?: number
): DevelopmentWorkspaceLock {
  const workspace = useSessionWorkspace(sessionId, refreshKey)
  const {
    overview,
    error: workspaceError,
    isLoading,
    isMutating,
    refresh,
    addRoot,
    setActiveRoot,
  } = workspace
  const [developmentRoot, setDevelopmentRoot] = useState<string | null>(null)
  const [rootError, setRootError] = useState<string | null>(null)
  const [isRootLoading, setIsRootLoading] = useState(import.meta.env.DEV)
  const [isLocking, setIsLocking] = useState(false)

  useEffect(() => {
    if (!import.meta.env.DEV) {
      setDevelopmentRoot(null)
      setIsRootLoading(false)
      return
    }

    let cancelled = false
    setIsRootLoading(true)
    setRootError(null)

    void (async () => {
      try {
        const root = Result.unwrap(await window.api.getDevelopmentWorkspaceRoot())
        if (!cancelled) {
          setDevelopmentRoot(root)
        }
      } catch (error) {
        if (!cancelled) {
          setRootError(error instanceof Error ? error.message : 'Failed to resolve dev root')
          setDevelopmentRoot(null)
        }
      } finally {
        if (!cancelled) {
          setIsRootLoading(false)
        }
      }
    })()

    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    if (!developmentRoot || !overview || isLocking || workspaceError) {
      return
    }

    const activeRoot = overview.activeWorkspaceRoot
    if (activeRoot === developmentRoot) {
      return
    }

    const hasDevRoot = overview.workspaceRoots.some((root) => root.path === developmentRoot)

    let cancelled = false
    setIsLocking(true)

    void (async () => {
      if (hasDevRoot) {
        await setActiveRoot(developmentRoot)
      } else {
        await addRoot(developmentRoot)
      }

      if (!cancelled) {
        setIsLocking(false)
      }
    })().catch(() => {
      if (!cancelled) {
        setIsLocking(false)
      }
    })

    return () => {
      cancelled = true
    }
  }, [addRoot, developmentRoot, isLocking, overview, setActiveRoot, workspaceError])

  const status = useMemo<DevelopmentWorkspaceLockStatus>(() => {
    if (!import.meta.env.DEV) {
      return 'disabled'
    }

    if (rootError || workspaceError) {
      return 'error'
    }

    if (isRootLoading || isLoading) {
      return 'loading'
    }

    if (!developmentRoot) {
      return 'unavailable'
    }

    if (isLocking || isMutating) {
      return 'locking'
    }

    return overview?.activeWorkspaceRoot === developmentRoot ? 'locked' : 'locking'
  }, [
    developmentRoot,
    isLocking,
    isRootLoading,
    isLoading,
    isMutating,
    overview?.activeWorkspaceRoot,
    rootError,
    workspaceError,
  ])

  return {
    developmentRoot,
    activeRoot: overview?.activeWorkspaceRoot ?? null,
    overview,
    status,
    error: rootError ?? workspaceError,
    refresh,
  }
}
