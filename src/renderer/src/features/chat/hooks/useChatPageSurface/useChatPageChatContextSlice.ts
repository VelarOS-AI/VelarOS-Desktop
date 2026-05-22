import {
  useAgentSurfaceRuntimeContext,
  type UseAgentSurfaceRuntimeContextParams,
  type UseAgentSurfaceRuntimeContextResult,
} from '@/features/agentSurface/hooks/useAgentSurfaceRuntimeContext'

export type UseChatPageChatContextSliceParams = UseAgentSurfaceRuntimeContextParams
export type UseChatPageChatContextSliceResult = UseAgentSurfaceRuntimeContextResult

export function useChatPageChatContextSlice(
  params: UseChatPageChatContextSliceParams
): UseChatPageChatContextSliceResult {
  return useAgentSurfaceRuntimeContext(params)
}
