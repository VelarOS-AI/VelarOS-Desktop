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
  desiredActiveRoot: string | null
  overview: SystemOverview | null
  status: DevelopmentWorkspaceLockStatus
  error: string | null
  refresh: () => Promise<void>
  ensureActiveRoot: (path: string) => Promise<void>
}

export function useDevelopmentWorkspaceLock(
  sessionId: string,
  refreshKey?: number,
  preferredActiveRoot?: string | null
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
  const desiredActiveRoot = preferredActiveRoot ?? developmentRoot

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

  const ensureActiveRoot = useMemo(
    () =>
      async (path: string): Promise<void> => {
        if (!overview) {
          return
        }

        if (overview.activeWorkspaceRoot === path) {
          return
        }

        const hasRoot = overview.workspaceRoots.some((root) => root.path === path)
        if (hasRoot) {
          await setActiveRoot(path)
          return
        }

        await addRoot(path)
      },
    [addRoot, overview, setActiveRoot]
  )

  useEffect(() => {
    if (!developmentRoot || !desiredActiveRoot || !overview || isLocking || workspaceError) {
      return
    }

    const activeRoot = overview.activeWorkspaceRoot
    if (activeRoot === desiredActiveRoot) {
      return
    }

    const hasDesiredRoot = overview.workspaceRoots.some((root) => root.path === desiredActiveRoot)

    let cancelled = false
    setIsLocking(true)

    void (async () => {
      if (hasDesiredRoot) {
        await setActiveRoot(desiredActiveRoot)
      } else {
        await addRoot(desiredActiveRoot)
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
  }, [
    addRoot,
    desiredActiveRoot,
    developmentRoot,
    isLocking,
    overview,
    setActiveRoot,
    workspaceError,
  ])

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

    return overview?.activeWorkspaceRoot === desiredActiveRoot ? 'locked' : 'locking'
  }, [
    desiredActiveRoot,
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
    desiredActiveRoot,
    overview,
    status,
    error: rootError ?? workspaceError,
    refresh,
    ensureActiveRoot,
  }
}
