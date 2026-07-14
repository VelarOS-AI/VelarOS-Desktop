import {
  useAgentSurfacePreflight,
  type UseAgentSurfacePreflightParams,
  type UseAgentSurfacePreflightResult,
} from '@/features/agentSurface/hooks/useAgentSurfacePreflight'

export type UseChatPagePreflightSliceParams = UseAgentSurfacePreflightParams
export type UseChatPagePreflightSliceResult = UseAgentSurfacePreflightResult

// @arch-guard:suspend velaros/code-style/forbid-trivial-function-wrapper 理由：聊天页保留 slice 命名边界，内部统一委托 agent surface 预检能力。
export function useChatPagePreflightSlice(
  params: UseChatPagePreflightSliceParams
): UseChatPagePreflightSliceResult {
  return useAgentSurfacePreflight(params)
}
