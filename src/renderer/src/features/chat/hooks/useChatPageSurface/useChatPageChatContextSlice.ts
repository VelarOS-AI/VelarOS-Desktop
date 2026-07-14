import {
  useAgentSurfaceRuntimeContext,
  type UseAgentSurfaceRuntimeContextParams,
  type UseAgentSurfaceRuntimeContextResult,
} from '@/features/agentSurface/hooks/useAgentSurfaceRuntimeContext'

export type UseChatPageChatContextSliceParams = UseAgentSurfaceRuntimeContextParams
export type UseChatPageChatContextSliceResult = UseAgentSurfaceRuntimeContextResult

// @arch-guard:suspend velaros/code-style/forbid-trivial-function-wrapper 理由：聊天页保留 slice 命名边界，内部统一委托 agent surface 运行时上下文。
export function useChatPageChatContextSlice(
  params: UseChatPageChatContextSliceParams
): UseChatPageChatContextSliceResult {
  return useAgentSurfaceRuntimeContext(params)
}
