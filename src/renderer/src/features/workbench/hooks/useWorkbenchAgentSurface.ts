import { useEffect, useRef } from 'react'

import {
  useAgentSurfaceRuntimeContext,
  useAgentSurfaceSessionFromRuntimeContext,
} from '@/features/agentSurface'
import { useSessionWorkspace } from '@/hooks/workspace/useSessionWorkspace'

interface UseWorkbenchAgentSurfaceParams {
  projectRoot: string
  composerPlaceholder?: string
}

interface UseWorkbenchAgentSurfaceWorkspaceSyncParams {
  projectRoot: string
  workspace: ReturnType<typeof useSessionWorkspace>
  sessionId: string
}

function useWorkbenchAgentSurfaceWorkspaceSync({
  projectRoot,
  workspace,
  sessionId,
}: UseWorkbenchAgentSurfaceWorkspaceSyncParams): void {
  const syncInFlightRef = useRef<string>(null)

  useEffect(() => {
    const normalizedProjectRoot = projectRoot.trim()
    const overview = workspace.overview

    if (!normalizedProjectRoot || !overview || workspace.isMutating) {
      return undefined
    }

    const hasProjectRoot = overview.workspaceRoots.some(
      (root) => root.path === normalizedProjectRoot
    )
    const isProjectRootActive = overview.activeWorkspaceRoot === normalizedProjectRoot

    if (hasProjectRoot && isProjectRootActive) {
      syncInFlightRef.current = null
      return undefined
    }

    const syncKey = [
      sessionId,
      normalizedProjectRoot,
      hasProjectRoot ? 'registered' : 'missing',
      overview.activeWorkspaceRoot ?? '',
    ].join(':')

    if (syncInFlightRef.current === syncKey) {
      return undefined
    }

    let disposed = false
    syncInFlightRef.current = syncKey

    const syncWorkspace = async (): Promise<void> => {
      try {
        if (!hasProjectRoot) {
          await workspace.addRoot(normalizedProjectRoot)
          return
        }

        await workspace.setActiveRoot(normalizedProjectRoot)
      } finally {
        if (!disposed) {
          syncInFlightRef.current = null
        }
      }
    }

    void syncWorkspace().catch(() => {
      if (!disposed) {
        syncInFlightRef.current = null
      }
    })

    return () => {
      disposed = true
    }
  }, [
    projectRoot,
    sessionId,
    workspace.addRoot,
    workspace.isMutating,
    workspace.overview,
    workspace.setActiveRoot,
  ])
}

export function useWorkbenchAgentSurface({
  projectRoot,
  composerPlaceholder,
}: UseWorkbenchAgentSurfaceParams): ReturnType<typeof useAgentSurfaceSessionFromRuntimeContext> {
  const runtimeContext = useAgentSurfaceRuntimeContext({})
  const workspace = useSessionWorkspace(
    runtimeContext.chatRuntime.currentSession.id,
    runtimeContext.workspaceRefreshKey
  )

  useWorkbenchAgentSurfaceWorkspaceSync({
    projectRoot,
    workspace,
    sessionId: runtimeContext.chatRuntime.currentSession.id,
  })

  return useAgentSurfaceSessionFromRuntimeContext({
    runtimeContext,
    agentSurfaceId: 'workbench-ai',
    composerPlaceholder,
    conversationWorkspace: {
      activeWorkspaceRoot: toNullable(workspace.overview?.activeWorkspaceRoot),
      workspaceRoots: workspace.overview?.workspaceRoots ?? [],
    },
  })
}
