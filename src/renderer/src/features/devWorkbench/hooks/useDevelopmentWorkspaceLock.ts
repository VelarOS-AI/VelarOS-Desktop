import { useEffect, useMemo, useState } from 'react'

import type { SystemOverview } from '@shared/types'
import { useLatest, useMemoizedFn, useMonotonicAsyncRequest } from '@hooks/generic'
import { useSessionWorkspace } from '@hooks/workspace/useSessionWorkspace'

export type DevelopmentWorkspaceLockStatus =
  | 'disabled'
  | 'loading'
  | 'locked'
  | 'locking'
  | 'unavailable'
  | 'error'

export interface DevelopmentWorkspaceLock {
  developmentRoot: Nullable<string>
  activeRoot: Nullable<string>
  desiredActiveRoot: Nullable<string>
  overview: Nullable<SystemOverview>
  status: DevelopmentWorkspaceLockStatus
  error: Nullable<string>
  refresh: () => Promise<void>
  ensureActiveRoot: (path: string) => Promise<void>
}

export function useDevelopmentWorkspaceLock(
  sessionId: string,
  refreshKey?: number,
  preferredActiveRoot?: LooseOptional<string>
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
  const addRootLatest = useLatest(addRoot)
  const setActiveRootLatest = useLatest(setActiveRoot)
  const developmentRoot: Nullable<string> = null
  const [isLocking, setIsLocking] = useState(false)
  const activeWorkspaceRoot = toNullable(overview?.activeWorkspaceRoot)
  const desiredActiveRoot = preferredActiveRoot ?? activeWorkspaceRoot

  const {
    abandonInFlightRequests: abandonDesiredRootLock,
    completeIfActive: completeDesiredRootLockIfActive,
    start: startDesiredRootLock,
  } = useMonotonicAsyncRequest()

  const ensureActiveRoot = useMemoizedFn(async (path: string): Promise<void> => {
    if (!overview) {
      return
    }

    if (overview.activeWorkspaceRoot === path) {
      return
    }

    const hasRoot = overview.workspaceRoots.some((root) => root.path === path)
    if (hasRoot) {
      await setActiveRootLatest.current(path)
      return
    }

    await addRootLatest.current(path)
  })

  useEffect(() => {
    if (!preferredActiveRoot || !desiredActiveRoot || !overview || workspaceError) {
      abandonDesiredRootLock()
      setIsLocking(false)
      return
    }

    const activeRoot = overview.activeWorkspaceRoot
    if (activeRoot === desiredActiveRoot) {
      abandonDesiredRootLock()
      setIsLocking(false)
      return
    }

    const hasDesiredRoot = overview.workspaceRoots.some((root) => root.path === desiredActiveRoot)
    const generation = startDesiredRootLock()
    setIsLocking(true)

    void (async () => {
      try {
        if (hasDesiredRoot) {
          await setActiveRootLatest.current(desiredActiveRoot)
        } else {
          await addRootLatest.current(desiredActiveRoot)
        }
      } finally {
        completeDesiredRootLockIfActive(generation, () => setIsLocking(false))
      }
    })()

    return () => {
      abandonDesiredRootLock()
    }
  }, [
    abandonDesiredRootLock,
    completeDesiredRootLockIfActive,
    desiredActiveRoot,
    overview,
    preferredActiveRoot,
    startDesiredRootLock,
    workspaceError,
  ])

  const status = useMemo<DevelopmentWorkspaceLockStatus>(() => {
    if (!import.meta.env.DEV) {
      return 'disabled'
    }

    if (workspaceError) {
      return 'error'
    }

    if (isLoading) {
      return 'loading'
    }

    if (!desiredActiveRoot) {
      return 'unavailable'
    }

    if (isLocking || isMutating) {
      return 'locking'
    }

    return activeWorkspaceRoot === desiredActiveRoot ? 'locked' : 'locking'
  }, [
    activeWorkspaceRoot,
    desiredActiveRoot,
    isLocking,
    isLoading,
    isMutating,
    workspaceError,
  ])

  return {
    developmentRoot,
    activeRoot: activeWorkspaceRoot,
    desiredActiveRoot,
    overview,
    status,
    error: workspaceError,
    refresh,
    ensureActiveRoot,
  }
}
