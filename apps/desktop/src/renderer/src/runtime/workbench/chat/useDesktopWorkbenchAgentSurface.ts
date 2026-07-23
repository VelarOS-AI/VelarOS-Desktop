import { useCallback, useEffect, useMemo, useRef } from 'react'

import { isEmpty, toNullable } from '@velaros/core'
import { WorkspaceRootSource, WorkspaceSpaceKind } from '@velaros/core/constants/workspaceSpaces'
import type { WorkspaceRootEntry } from '@velaros/core/types'
import { createWorkbenchChatSurfaceScope } from '@velaros/workbench/composition'
import { workbenchHost } from '@velaros/workbench/host'
import { resolveWorkbenchCrossProjectRoots } from '@velaros/workbench/models/chat/workbenchCrossProjectRoots'
import { readWorkbenchProjects } from '@velaros/workbench/models/project/workbenchProjects'

import type { ChatComposerSubmission } from '@hooks/chat/runtime/models/chatTypes'
import {
  useAgentSurfaceRuntimeContext,
  useAgentSurfaceSessionFromRuntimeContext,
} from '@/features/agentSurface'
import { useSessionWorkspace } from '@/hooks/workspace/useSessionWorkspace'
import { createWorkbenchMainSettingsLocationOpener } from '@/runtime/workbench/workbenchMainSettingsNavigation'

interface UseDesktopWorkbenchAgentSurfaceParams {
  projectRoot: string
  composerPlaceholder?: string
}

interface UseDesktopWorkbenchAgentSurfaceWorkspaceSyncParams {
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

function useDesktopWorkbenchAgentSurfaceWorkspaceSync({
  projectRoot,
  workspace,
  sessionId,
}: UseDesktopWorkbenchAgentSurfaceWorkspaceSyncParams): void {
  const syncInFlightRef = useRef<string>(null)

  useEffect(() => {
    const normalizedProjectRoot = projectRoot.trim()
    const overview = workspace.overview

    if (!normalizedProjectRoot || !overview || workspace.isMutating) return undefined

    const registeredRootPaths = new Set(overview.workspaceRoots.map((root) => root.path))
    const relatedRootPaths = resolveWorkbenchCrossProjectRoots(
      normalizedProjectRoot,
      readWorkbenchProjects()
    )
    const missingRootPaths = relatedRootPaths.filter(
      (rootPath) => !registeredRootPaths.has(rootPath)
    )
    const isProjectRootActive = overview.activeWorkspaceRoot === normalizedProjectRoot

    if (isEmpty(missingRootPaths) && isProjectRootActive) {
      syncInFlightRef.current = null
      return undefined
    }

    const syncKey = [
      sessionId,
      normalizedProjectRoot,
      missingRootPaths.join('|'),
      overview.activeWorkspaceRoot ?? '',
    ].join(':')

    if (syncInFlightRef.current === syncKey) return undefined

    let disposed = false
    syncInFlightRef.current = syncKey

    const syncWorkspace = async (): Promise<void> => {
      try {
        for (const rootPath of missingRootPaths) {
          await workspace.addRoot(rootPath, { activate: false })
        }

        if (!isProjectRootActive) {
          await workspace.setActiveRoot(normalizedProjectRoot)
        }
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

export function useDesktopWorkbenchAgentSurface({
  projectRoot,
  composerPlaceholder,
}: UseDesktopWorkbenchAgentSurfaceParams): ReturnType<
  typeof useAgentSurfaceSessionFromRuntimeContext
> {
  const normalizedProjectRoot = projectRoot.trim()
  const surfaceScope = useMemo(
    () => createWorkbenchChatSurfaceScope(normalizedProjectRoot),
    [normalizedProjectRoot]
  )
  const openSettingsLocation = useMemo(
    () => createWorkbenchMainSettingsLocationOpener(workbenchHost.shell),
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

  useDesktopWorkbenchAgentSurfaceWorkspaceSync({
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
