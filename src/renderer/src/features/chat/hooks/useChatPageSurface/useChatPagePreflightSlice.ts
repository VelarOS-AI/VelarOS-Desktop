import {
  useAgentSurfacePreflight,
  type UseAgentSurfacePreflightParams,
  type UseAgentSurfacePreflightResult,
} from '@/features/agentSurface/hooks/useAgentSurfacePreflight'

export type UseChatPagePreflightSliceParams = UseAgentSurfacePreflightParams
export type UseChatPagePreflightSliceResult = UseAgentSurfacePreflightResult

export function useChatPagePreflightSlice(
  params: UseChatPagePreflightSliceParams
): UseChatPagePreflightSliceResult {
  return useAgentSurfacePreflight(params)
}
