import { useAgentSurfaceSession } from './useAgentSurfaceSession'

interface UseMemoryManagerAgentSurfaceParams {
  composerPlaceholder?: string
}

export function useMemoryManagerAgentSurface({
  composerPlaceholder,
}: UseMemoryManagerAgentSurfaceParams): ReturnType<typeof useAgentSurfaceSession> {
  return useAgentSurfaceSession({
    agentSurfaceId: 'memory-manager',
    developerContext: 'memory-manager',
    composerPlaceholder,
    conversationWorkspace: {
      activeWorkspaceRoot: null,
      workspaceRoots: [],
    },
  })
}
