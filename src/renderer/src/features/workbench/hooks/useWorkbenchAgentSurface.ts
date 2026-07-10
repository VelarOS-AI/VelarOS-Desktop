import { useCallback, useEffect, useMemo, useRef } from 'react'

import { WorkspaceRootSource, WorkspaceSpaceKind } from '@velaros/core/constants/workspaceSpaces'
import type { WorkspaceRootEntry } from '@velaros/core/types'

import type { ChatComposerSubmission } from '@hooks/chat/runtime/models/chatTypes'
import type { ChatFolderSurfaceScope } from '@hooks/chat/runtime/models/chatTypes'
import {
  useAgentSurfaceRuntimeContext,
  useAgentSurfaceSessionFromRuntimeContext,
} from '@/features/agentSurface'
import { createWorkbenchMainSettingsLocationOpener } from '@/features/workbench/models/navigation/workbenchMainSettingsNavigation'
import { useSessionWorkspace } from '@/hooks/workspace/useSessionWorkspace'
import { rendererIpc } from '@/ipc'

interface UseWorkbenchAgentSurfaceParams {
  projectRoot: string
  composerPlaceholder?: string
}

interface UseWorkbenchAgentSurfaceWorkspaceSyncParams {
  projectRoot: string
  workspace: ReturnType<typeof useSessionWorkspace>
  sessionId: string
}

function buildWorkbenchConversationWorkspaceRoots(
  projectRoot: string,
  roots: readonly WorkspaceRootEntry[] = []
): WorkspaceRootEntry[] {
  const normalizedProjectRoot = projectRoot.trim()
  if (!normalizedProjectRoot) return [...roots]

  let hasProjectRoot = false
  const nextRoots = roots.map((root) => {
    const active = root.path === normalizedProjectRoot
    hasProjectRoot ||= active
    return root.active === active ? root : { ...root, active }
  })

  if (hasProjectRoot) return nextRoots

  return [
    {
      path: normalizedProjectRoot,
      active: true,
      exists: true,
      removable: false,
      source: WorkspaceRootSource.Project,
    },
    ...nextRoots.map((root) => (root.active ? { ...root, active: false } : root)),
  ]
}

function createWorkbenchChatSurfaceScope(projectRoot: string): ChatFolderSurfaceScope {
  return {
    surface: 'workbench',
    projectRoot,
  }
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

    if (!normalizedProjectRoot || !overview || workspace.isMutating) return undefined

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

    if (syncInFlightRef.current === syncKey) return undefined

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
  const normalizedProjectRoot = projectRoot.trim()
  const surfaceScope = useMemo(
    () => createWorkbenchChatSurfaceScope(normalizedProjectRoot),
    [normalizedProjectRoot]
  )
  const openSettingsLocation = useMemo(
    () => createWorkbenchMainSettingsLocationOpener(rendererIpc.app),
    []
  )
  const runtimeContext = useAgentSurfaceRuntimeContext({
    onOpenSettingsLocation: openSettingsLocation,
    surfaceScope,
  })
  const workspace = useSessionWorkspace(
    runtimeContext.chatRuntime.currentSession.id,
    runtimeContext.workspaceRefreshKey
  )
  const workbenchSendMessage = useCallback(
    async (submission: ChatComposerSubmission): Promise<void> =>
      runtimeContext.chatRuntime.sendMessage({
        ...submission,
        space: WorkspaceSpaceKind.Project,
        pureChatMode: false,
        workspaceRootOverride: normalizedProjectRoot,
      }),
    [normalizedProjectRoot, runtimeContext.chatRuntime.sendMessage]
  )
  const workbenchRuntimeContext = {
    ...runtimeContext,
    chatRuntime: {
      ...runtimeContext.chatRuntime,
      sendMessage: workbenchSendMessage,
    },
  }
  const conversationWorkspaceRoots = useMemo(
    () =>
      buildWorkbenchConversationWorkspaceRoots(
        normalizedProjectRoot,
        workspace.overview?.workspaceRoots
      ),
    [normalizedProjectRoot, workspace.overview?.workspaceRoots]
  )

  useWorkbenchAgentSurfaceWorkspaceSync({
    projectRoot: normalizedProjectRoot,
    workspace,
    sessionId: runtimeContext.chatRuntime.currentSession.id,
  })

  return useAgentSurfaceSessionFromRuntimeContext({
    runtimeContext: workbenchRuntimeContext,
    agentSurfaceId: 'workbench-ai',
    composerPlaceholder,
    composerWorkspaceSpace: WorkspaceSpaceKind.Project,
    conversationWorkspace: {
      activeWorkspaceRoot: toNullable(normalizedProjectRoot),
      workspaceRoots: conversationWorkspaceRoots,
    },
  })
}
