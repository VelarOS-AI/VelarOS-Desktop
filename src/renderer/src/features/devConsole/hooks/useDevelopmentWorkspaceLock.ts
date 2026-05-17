import { useEffect, useMemo, useState } from 'react'

import { Result } from '@shared/result'
import type { SystemOverview } from '@shared/types'
import { useLatest, useMemoizedFn, useMonotonicAsyncRequest } from '@hooks/generic'
import { useSessionWorkspace } from '@hooks/workspace/useSessionWorkspace'
import { rendererIpc } from '@/ipc'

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
  const [developmentRoot, setDevelopmentRoot] = useState<Nullable<string>>(null)
  const [rootError, setRootError] = useState<Nullable<string>>(null)
  const [isRootLoading, setIsRootLoading] = useState(import.meta.env.DEV)
  const [isLocking, setIsLocking] = useState(false)
  const desiredActiveRoot = preferredActiveRoot ?? developmentRoot

  const {
    abandonInFlightRequests: abandonDevRootRequest,
    completeIfActive: completeDevRootRequestIfActive,
    isActive: isDevRootRequestActive,
    start: startDevRootRequest,
  } = useMonotonicAsyncRequest()

  const {
    abandonInFlightRequests: abandonDesiredRootLock,
    completeIfActive: completeDesiredRootLockIfActive,
    start: startDesiredRootLock,
  } = useMonotonicAsyncRequest()

  useEffect(() => {
    if (!import.meta.env.DEV) {
      abandonDevRootRequest()
      setDevelopmentRoot(null)
      setIsRootLoading(false)
      setRootError(null)
      return
    }

    const generation = startDevRootRequest()
    setIsRootLoading(true)
    setRootError(null)

    void (async () => {
      try {
        const root = Result.unwrap(await rendererIpc.selfIteration.getDevelopmentWorkspaceRoot())
        if (!isDevRootRequestActive(generation)) {
          return
        }

        setDevelopmentRoot(root)
        setRootError(null)
      } catch (error) {
        if (!isDevRootRequestActive(generation)) {
          return
        }

        setRootError(error instanceof Error ? error.message : 'Failed to resolve dev root')
        setDevelopmentRoot(null)
      } finally {
        completeDevRootRequestIfActive(generation, () => setIsRootLoading(false))
      }
    })()
  }, [
    abandonDevRootRequest,
    completeDevRootRequestIfActive,
    isDevRootRequestActive,
    startDevRootRequest,
  ])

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
    if (!developmentRoot || !desiredActiveRoot || !overview || workspaceError) {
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
    developmentRoot,
    overview,
    startDesiredRootLock,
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
    activeRoot: (isPresent(overview?.activeWorkspaceRoot) ? overview?.activeWorkspaceRoot : null),
    desiredActiveRoot,
    overview,
    status,
    error: rootError ?? workspaceError,
    refresh,
    ensureActiveRoot,
  }
}
